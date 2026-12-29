import type { PaperAccount, accountMetrics } from './paperAccount';
import type { WidgetStorage } from '../../src/widget';
export interface SyncStorage {get(key:string):string|null;set(key:string,value:string):void;remove(key:string):void;}

const API = '/api/chart';
const KEYS = ['chartise-public-v1','chartise-public-market-watch-v1','chartise-public-watchlists-v2','chartise-pine-draft-v1','chartise-public-paper-replay-v2'] as const;
type CloudKey = typeof KEYS[number];
export type CloudStatus = 'guest' | 'unavailable' | 'saved' | 'pending' | 'conflict' | 'expired' | 'error';
type Item = {value: string | null; version: number};
type CloudDelivery = { key: string; version: number; updated_at: number };
export class CloudError extends Error {
  constructor(public readonly status: number, public readonly code: string) {super(code);}
}
async function request<T>(path: string, method='GET', account?: string, value?: unknown): Promise<T> {
  const headers: Record<string,string> = {Accept:'application/json'};
  if(account)headers['X-Chart-Account']=account;
  if(value!==undefined)headers['Content-Type']='application/json';
  const response=await fetch(API+path,{method,headers,credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),...(value!==undefined?{body:JSON.stringify(value)}:{})});
  const body: unknown=await response.json().catch(()=>null);
  if(!response.ok)throw new CloudError(response.status,body&&typeof body==='object'&&'error' in body?String(body.error):'REQUEST_FAILED');
  if(!body || typeof body!=='object')throw new CloudError(502,'INVALID_RESPONSE');
  return body as T;
}

export type AlertCondition = 'above'|'below'|'cross_up'|'cross_down';
export interface ServerAlert {
  id:string;symbol:string;condition:AlertCondition;threshold:number;created_at:number;
  state:'active'|'triggered'|'cancelled';last_price:number|null;last_quote_at:number|null;last_poll_at:number|null;trigger_price:number|null;triggered_at:number|null;read_at:number|null;
}

/**
 * Account data never falls back to the guest's storage. Cloud writes use
 * per-document compare-and-swap and stop on conflicts or account switches.
 */
export class ChartCloud {
  readonly userId: string | null;
  private items=new Map<string,Item>();
  private dirty=new Map<string,string|null>();
  private blocked=new Set<string>();
  private inFlight: Promise<void>|null=null;
  private timer: ReturnType<typeof setTimeout>|null=null;
  private callbacks=new Set<()=>void>();
  private paused=false;
  status:CloudStatus;
  private constructor(userId:string|null,status:CloudStatus){this.userId=userId;this.status=status;}
  static guest():ChartCloud{return new ChartCloud(null,'guest');}
  static async connect():Promise<ChartCloud>{
    let session:{userId:string};
    try {
      session=await request('/session');
      if(typeof session.userId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(session.userId))throw new Error('Invalid identity');
    }catch(error){
      return new ChartCloud(null,error instanceof CloudError&&error.status===401?'guest':'unavailable');
    }
    const cloud=new ChartCloud(session.userId,'saved');
    try {
      const data=await request<{items:{key:string;value:string|null;version:number}[]}>('/cloud','GET',session.userId);
      if(!Array.isArray(data.items))throw new Error('Invalid items');
      for(const row of data.items) {
        if(KEYS.includes(row.key as CloudKey)&&Number.isSafeInteger(row.version)&&row.version>0&&(row.value===null||typeof row.value==='string'))cloud.items.set(row.key,{value:row.value,version:row.version});
      }
    }catch{
      cloud.paused=true;cloud.status='error';
    }
    return cloud;
  }
  onChange(listener:()=>void):()=>void {this.callbacks.add(listener);return()=>this.callbacks.delete(listener);}
  private notify(){for(const fn of this.callbacks)fn();}
  private update(status:CloudStatus){this.status=status;this.notify();}
  get hasUnsaved(){return this.dirty.size>0;}
  get usable(){return !!this.userId&&!this.paused;}
  readonly storage:SyncStorage={
    get:key=>this.dirty.has(key)?this.dirty.get(key)??null:this.items.get(key)?.value??null,
    set:(key,value)=>this.put(key,value),
    remove:key=>this.put(key,null)
  };
  private put(key:string,value:string|null){
    if(!this.userId||!KEYS.includes(key as CloudKey))return;
    if(this.storage.get(key)===value)return;
    this.dirty.set(key,value);
    if(this.paused){this.notify();return;}
    this.update(this.blocked.size?'conflict':'pending');
    if(this.timer)clearTimeout(this.timer);
    this.timer=setTimeout(()=>{void this.flush();},600);
  }
  async flush():Promise<boolean>{
    if(this.timer){clearTimeout(this.timer);this.timer=null;}
    if(this.paused||!this.userId)return !this.hasUnsaved;
    if(this.inFlight){await this.inFlight;return !this.hasUnsaved;}
    const user=this.userId;
    this.inFlight=(async()=>{
      while(!this.paused) {
        const next=[...this.dirty].find(([key])=>!this.blocked.has(key));
        if(!next)break;
        const [key,value]=next;
        try {
          const r=await request<CloudDelivery>('/cloud','PUT',user,{key,value,version:this.items.get(key)?.version??0});
          if(r.key!==key||!Number.isSafeInteger(r.version))throw new Error('Invalid revision');
          this.items.set(key,{value,version:r.version});
          if(this.dirty.get(key)===value)this.dirty.delete(key);
        }catch(error){
          if(error instanceof CloudError&&error.code==='CLOUD_CONFLICT'){this.blocked.add(key);this.update('conflict');continue;}
          if(error instanceof CloudError&&(error.status===401||error.code==='ACCOUNT_CHANGED')){this.paused=true;this.update('expired');break;}
          this.update('error');break;
        }
      }
      if(!this.paused&&this.status!=='error')this.update(this.blocked.size?'conflict':this.hasUnsaved?'pending':'saved');
    })();
    await this.inFlight;this.inFlight=null;
    return !this.hasUnsaved;
  }
  exportUnsaved():string {
    return JSON.stringify({format:'chartise-cloud-draft-v1',exportedAt:new Date().toISOString(),items:[...this.dirty].map(([key,value])=>({key,value}))},null,2);
  }
  /** Validate and recover an exported draft without silently overwriting existing cloud docs. */
  importUnsavedDraft(rawJson:string,options?:{overwrite?:boolean}):{imported:number;skipped:number;recoveryKeys:string[]} {
    let parsed:unknown;
    try{parsed=JSON.parse(rawJson);}catch{throw new Error('Invalid draft JSON');}
    if(!parsed||typeof parsed!=='object'||(parsed as {format?:string}).format!=='chartise-cloud-draft-v1'||!Array.isArray((parsed as {items?:unknown}).items)){
      throw new Error('Unsupported draft format (expected chartise-cloud-draft-v1)');
    }
    const items=(parsed as {items:Array<{key?:unknown;value?:unknown}>}).items;
    let imported=0,skipped=0;
    const recoveryKeys:string[]=[];
    for(const item of items){
      if(!item||typeof item.key!=='string'||typeof item.value!=='string'||!(KEYS as readonly string[]).includes(item.key)){skipped++;continue;}
      const existsInCloud=this.items.has(item.key)||this.dirty.has(item.key);
      if(existsInCloud&&!options?.overwrite){
        const recoveryKey=`chartise.recovered-draft.${item.key}.${Date.now()}`;
        try{if(typeof localStorage!=='undefined'){localStorage.setItem(recoveryKey,item.value);recoveryKeys.push(recoveryKey);}else{skipped++;continue;}}catch{skipped++;continue;}
        imported++;
        continue;
      }
      this.put(item.key,item.value);
      imported++;
    }
    if(this.hasUnsaved)this.update(this.blocked.size?'conflict':'pending');
    return {imported,skipped,recoveryKeys};
  }
  async retry():Promise<boolean>{
    if(this.paused||this.blocked.size)return false;
    this.update(this.hasUnsaved?'pending':'saved');
    return this.flush();
  }
  /** Import only absent documents after the user deliberately chooses to do so. */
  async importMissingGuest(guest:WidgetStorage):Promise<boolean>{
    if(!this.usable)return false;
    for(const key of KEYS) {
      if(this.items.has(key)||this.dirty.has(key))continue;
      const guestValue=await guest.get(key);
      if(guestValue!==null)this.put(key,guestValue);
    }
    return this.flush();
  }
  async beginLogin():Promise<void>{
    const data=await request<{url:string}>('/auth/start','POST',undefined,{});
    const url=new URL(data.url);
    if(url.origin!=='https://app.chartise.com'||url.pathname!=='/api/v1/chart-sso')throw new Error('Invalid sign-in URL');
    window.location.assign(url.href);
  }
  async logout():Promise<void>{
    if(!this.userId)return;
    if(this.hasUnsaved&&!await this.flush())throw new Error('Unsaved account changes');
    await request('/auth/logout','POST',this.userId,{});
    this.paused=true;window.location.replace(window.location.pathname);
  }
  async paper():Promise<{version:number;account:PaperAccount;metrics:ReturnType<typeof accountMetrics>}>{
    if(!this.userId)throw new CloudError(401,'SIGN_IN_REQUIRED');
    return request('/paper','GET',this.userId);
  }
  async paperCommand(command:Record<string,unknown>):Promise<{version:number;account:PaperAccount;metrics:ReturnType<typeof accountMetrics>}>{
    if(!this.userId)throw new CloudError(401,'SIGN_IN_REQUIRED');
    return request('/paper','POST',this.userId,command);
  }
  async alerts():Promise<ServerAlert[]>{
    if(!this.userId)return [];
    return (await request<{items:ServerAlert[]}>('/alerts','GET',this.userId)).items;
  }
  async createAlert(symbol:string,condition:AlertCondition,threshold:number):Promise<void>{
    if(!this.userId)throw new CloudError(401,'SIGN_IN_REQUIRED');
    await request('/alerts','POST',this.userId,{symbol,condition,threshold});
  }
  async updateAlert(id:string,operation:'cancel'|'delete'|'read'):Promise<void>{
    if(!this.userId)throw new CloudError(401,'SIGN_IN_REQUIRED');
    await request('/alerts/'+encodeURIComponent(id)+(operation==='read'?'/read':''),operation==='delete'?'DELETE':'PATCH',this.userId);
  }
}

export function deviceStorage(userId:string|null):Storage {
  // A signed-in paper simulation is per device, never shared with guests or
  // another Chartise user. The browser remains the execution authority.
  const prefix=userId?'chartise-user:'+userId+':':'';
  return {
    get length(){return 0;},key:()=>null,clear:()=>{throw new Error('Scoped storage cannot be cleared');},
    getItem:key=>localStorage.getItem(prefix+key),
    setItem:(key,value)=>localStorage.setItem(prefix+key,value),
    removeItem:key=>localStorage.removeItem(prefix+key)
  };
}

export function browserPreferences():SyncStorage {
  return {
    get:key=>{try {return localStorage.getItem(key);}catch{return null;}},
    set:(key,value)=>{localStorage.setItem(key,value);},
    remove:key=>{localStorage.removeItem(key);}
  };
}
