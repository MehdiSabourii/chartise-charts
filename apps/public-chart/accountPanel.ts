import { registerIcon, svg16 } from '../../src/core/icons';
import { msg } from '../../src/core/i18n/message';
import { registerSidePanel } from '../../src/plugin';
import type { WidgetStorage } from '../../src/widget';
import { ChartCloud, CloudError, type AlertCondition, type ServerAlert } from './cloud';
import type { ChartisePublicProvider } from './chartiseProvider';

function label(fa:boolean,en:string,translated:string){return fa?translated:en;}
function element<K extends keyof HTMLElementTagNameMap>(doc:Document,tag:K,text?:string,cls?:string):HTMLElementTagNameMap[K] {
  const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;
}
function download(doc:Document,filename:string,content:string){
  const href=URL.createObjectURL(new Blob([content],{type:'application/json'}));
  const a=element(doc,'a');a.href=href;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
}
export function registerAccountPanels(cloud:ChartCloud,guest:WidgetStorage,provider:ChartisePublicProvider,isEmbed:boolean,sharedPreview:boolean):void {
  registerIcon('chartise-account',svg16('<circle cx="8" cy="5" r="3"/><path d="M2 14c0-6 12-6 12 0"/>'));
  registerIcon('chartise-server-alerts',svg16('<path d="M3 11h10l-1.6-2V5a3.4 3.4 0 0 0-6.8 0v4zM6 13a2 2 0 0 0 4 0"/>'));
  registerSidePanel({
    id:'chartise-account',title:msg('chartise.account.title','Chartise Account'),icon:'chartise-account',order:18,width:350,minWidth:280,maxWidth:500,resizable:true,
    mount(ctx,body){
      const doc=body.ownerDocument;
      const root=element(doc,'section',undefined,'cp-panel');body.replaceChildren(root);
      let busy=false,error='',off=()=>{};
      const render=()=>{
        const fa=ctx.i18n.direction==='rtl',tr=(en:string,translated:string)=>label(fa,en,translated);
        root.replaceChildren();
        const status=element(doc,'div',undefined,'cp-muted');status.setAttribute('role','status');
        const messages={guest:tr('Guest — charts stay in this browser.','مهمان — چارت در همین مرورگر ذخیره می‌شود.'),unavailable:tr('Cloud service unavailable. Guest charts still work.','سرویس ابری در دسترس نیست؛ چارت مهمان فعال است.'),saved:tr('Signed in · cloud documents saved.','وارد شده‌اید · اسناد ابری ذخیره شده‌اند.'),pending:tr('Saving changes…','در حال ذخیره تغییرات…'),conflict:tr('Another device changed this document. Your changes were not overwritten. Export your draft before reloading.','دستگاه دیگری سند را تغییر داده است. تغییرات شما بازنویسی نشده‌اند؛ ابتدا پیش‌نویس را دانلود کنید.'),expired:tr('Session expired or account changed. Reload to reconnect.','نشست منقضی یا حساب تغییر کرده؛ دوباره بارگذاری کنید.'),error:tr('Cloud save/load failed. Unconfirmed changes stay in this tab.','ذخیره یا دریافت ابری ناموفق بود؛ تغییرات تأییدنشده در این تب باقی می‌ماند.')};
        status.textContent=error||messages[cloud.status];root.append(status);
        const button=(name:string,run:()=>Promise<void>|void,primary=false)=>{
          const b=element(doc,'button',name,'cp-button'+(primary?' cp-button-primary':''));b.disabled=busy;b.onclick=async()=>{if(busy)return;busy=true;error='';render();try{await run();}catch(e){error=e instanceof CloudError?tr('Service error: ','خطای سرویس: ')+e.code:tr('Action could not be completed.','عملیات انجام نشد.');}finally{busy=false;render();}};root.append(b);
        };
        if(isEmbed){
          const a=element(doc,'a',tr('Open standalone chart for account features','برای امکانات حساب، چارت را جداگانه باز کنید'),'cp-button cp-button-primary');a.href='https://chart.chartise.com/';a.target='_blank';a.rel='noopener noreferrer';root.append(a);return;
        }
        if(!cloud.userId){
          button(tr('Sign in with Chartise','ورود با حساب چارتایز'),()=>cloud.beginLogin(),true);
          return;
        }
        root.append(element(doc,'p',tr('Layouts, watchlists, Pine drafts and replay results sync to your account. Server Paper Trading uses your shared virtual account; local replay stays separate.','چیدمان، واچ‌لیست، پیش‌نویس پایـن و نتیجه ریپلی با حساب همگام می‌شوند. پیپر سروری با حساب مشترک اجرا می‌شود؛ ریپلی محلی جداست.'),'cp-muted'));
        if(cloud.hasUnsaved)button(tr('Export unsaved changes','دانلود تغییرات ذخیره‌نشده'),()=>download(doc,'chartise-unsaved.json',cloud.exportUnsaved()));
        if(cloud.status==='conflict'||cloud.status==='expired'||cloud.status==='error')button(tr('Reload account data','بارگذاری دوباره حساب'),()=>{if(!cloud.hasUnsaved||window.confirm(tr('Discard unsaved changes? Export them first.','تغییرات ذخیره‌نشده کنار گذاشته شوند؟ ابتدا دانلود کنید.')))window.location.reload();});
        if(cloud.usable&&cloud.status!=='conflict'&&!sharedPreview){
          button(tr('Save now','ذخیره اکنون'),async()=>{if(!await cloud.retry())throw new Error('Pending');},true);
          button(tr('Import missing guest documents','واردکردن اسناد مهمانِ موجود‌نبوده'),async()=>{
            if(!window.confirm(tr('Import only documents not already in this account?','فقط اسنادی که در حساب وجود ندارند وارد شوند؟')))return;
            if(!await cloud.importMissingGuest(guest))throw new Error('Pending');window.location.reload();
          });
        }
        if(!sharedPreview)button(tr('Sign out of chart','خروج از چارت'),()=>cloud.logout());
      };
      off=cloud.onChange(render);render();
      return {onChart:render,onOpen:render,destroy:off};
    }
  });
  registerSidePanel({
    id:'chartise-server-alerts',title:msg('chartise.serverAlerts.title','Server Alerts'),icon:'chartise-server-alerts',order:25,width:365,minWidth:290,maxWidth:560,resizable:true,
    mount(ctx,body){
      const doc=body.ownerDocument,root=element(doc,'section',undefined,'cp-panel');root.style.overflowY='auto';body.replaceChildren(root);
      let disposed=false,requestId=0,timer:ReturnType<typeof setInterval>|null=null;
      let rows:ServerAlert[]=[],busy=false,error='',symbol='',condition:AlertCondition='above',price='',filterState:'all'|'active'|'triggered'|'cancelled'='all';
      const refresh=async()=>{
        if(!cloud.userId||disposed||isEmbed||sharedPreview)return;
        if(root.contains(doc.activeElement)&&['INPUT','SELECT','TEXTAREA'].includes(doc.activeElement?.tagName??''))return;
        const id=++requestId;
        try{const items=await cloud.alerts();if(disposed||id!==requestId)return;rows=items;error='';render();}
        catch(e){if(disposed||id!==requestId)return;error=e instanceof CloudError?e.code:'REQUEST_FAILED';render();}
      };
      const render=()=>{
        if(disposed)return;
        const fa=ctx.i18n.direction==='rtl',tr=(en:string,translated:string)=>label(fa,en,translated);
        root.replaceChildren();
        if(!cloud.userId||isEmbed||sharedPreview){root.append(element(doc,'div',tr('Sign in on the standalone chart to create persistent alerts.','برای هشدار دائمی در چارت مستقل وارد حساب شوید.'),'cp-muted'));return;}
        const heading=element(doc,'strong',tr('One-time price alert','هشدار یک‌بارۀ قیمت'));root.append(heading);
        const errorText=(code:string)=>{
          const map:Record<string,[string,string]>={
            INVALID_PRICE:['Enter a positive numeric price.','قیمت عددی مثبت وارد کنید.'],
            REQUEST_FAILED:['Request failed. Please retry.','درخواست ناموفق بود؛ دوباره تلاش کنید.'],
            UNAUTHORIZED:['Session expired. Sign in again.','نشست منقضی شده؛ دوباره وارد شوید.'],
            RATE_LIMITED:['Too many requests. Wait a moment.','تعداد درخواست زیاد است؛ کمی صبر کنید.'],
          };
          const m=map[code];
          return m?tr(m[0],m[1]):tr('Service error: ','خطای سرویس: ')+code;
        };
        const status=element(doc,'div',error?errorText(error):tr('The server checks fresh reference quotes even when this tab closes. Triggered alerts appear in the inbox below.','سرور حتی با بسته‌شدن تب، مظنه معتبر مرجع را بررسی می‌کند. هشدار فعال‌شده در فهرست زیر ثبت می‌شود.'),'cp-muted');status.setAttribute('role','status');root.append(status);
        const sym=element(doc,'input',undefined,'cp-input');sym.value=symbol||provider.resolveAlias(ctx.symbol);sym.setAttribute('aria-label',tr('Symbol','نماد'));sym.oninput=()=>{symbol=sym.value;};
        const sel=element(doc,'select',undefined,'cp-select');sel.setAttribute('aria-label',tr('Alert condition','شرط هشدار'));
        const options:Record<AlertCondition,string>={above:tr('At or above','برابر یا بالاتر'),below:tr('At or below','برابر یا پایین‌تر'),cross_up:tr('Crosses upward','عبور رو به بالا'),cross_down:tr('Crosses downward','عبور رو به پایین')};
        for(const [key,text] of Object.entries(options)){const option=element(doc,'option',text);option.value=key;sel.append(option);}sel.value=condition;sel.onchange=()=>{condition=sel.value as AlertCondition;};
        const input=element(doc,'input',undefined,'cp-input');input.type='number';input.min='0';input.step='any';input.value=price;input.placeholder=tr('Price','قیمت');input.setAttribute('aria-label',tr('Threshold price','قیمت آستانه'));input.oninput=()=>{price=input.value;};
        const fields=element(doc,'div',undefined,'cp-grid');fields.append(sym,sel,input);root.append(fields);
        const save=element(doc,'button',tr('Create server alert','ساخت هشدار سروری'),'cp-button cp-button-primary');save.disabled=busy;
        save.onclick=async()=>{
          if(busy)return;busy=true;error='';
          try{
            const threshold=Number(input.value),ticker=provider.resolveAlias(sym.value);
            if(!Number.isFinite(threshold)||threshold<=0)throw new CloudError(400,'INVALID_PRICE');
            await cloud.createAlert(ticker,condition,threshold);price='';symbol=ticker;await refresh();
          }catch(e){error=e instanceof CloudError?e.code:'REQUEST_FAILED';}finally{busy=false;render();}
        };root.append(save);
        const entries=element(doc,'section',undefined,'cp-section');const inbox=rows.filter(a=>a.state==='triggered'&&a.read_at===null).length;
        entries.append(element(doc,'strong',tr('Alerts · unread ','هشدارها · خوانده‌نشده ')+inbox));
        const filterRow=element(doc,'div',undefined,'cp-row');
        const filterSel=element(doc,'select',undefined,'cp-select');filterSel.setAttribute('aria-label',tr('Filter alerts','فیلتر هشدارها'));
        for(const [k,v] of [['all',tr('All','همه')],['active',tr('Watching','در حال پایش')],['triggered',tr('Triggered','فعال‌شده')],['cancelled',tr('Cancelled','لغوشده')]] as const){const o=element(doc,'option',v);o.value=k;filterSel.append(o);}
        filterSel.value=filterState;filterSel.onchange=()=>{filterState=filterSel.value as typeof filterState;render();};
        filterRow.append(filterSel);
        if(inbox>0){const markAll=element(doc,'button',tr('Mark all read','همه خوانده شد'),'cp-button');markAll.disabled=busy;markAll.onclick=async()=>{if(busy)return;busy=true;try{for(const item of rows)if(item.state==='triggered'&&item.read_at===null)await cloud.updateAlert(item.id,'read');await refresh();}catch(e){error=e instanceof CloudError?e.code:'REQUEST_FAILED';}finally{busy=false;render();}};filterRow.append(markAll);}
        entries.append(filterRow);
        const visibleRows=filterState==='all'?rows:rows.filter(a=>a.state===filterState);
        if(!visibleRows.length)entries.append(element(doc,'div',tr('No alerts match this filter.','هشداری با این فیلتر نیست.'),'cp-empty'));
        for(const a of visibleRows){
          const item=element(doc,'div',undefined,'cp-section');item.style.cssText='padding:8px;border:1px solid rgba(148,163,184,.2);border-radius:8px';
          item.append(element(doc,'strong',a.symbol+' · '+options[a.condition]+' '+a.threshold));
          const state=a.state==='triggered'?tr('Triggered','فعال‌شده'):a.state==='active'?tr('Watching','در حال پایش'):tr('Cancelled','لغوشده');
          const q=a.last_quote_at&&Date.now()-a.last_quote_at<=30000?tr('Fresh quote','مظنه تازه'):tr('No fresh quote','بدون مظنه معتبر');
          item.append(element(doc,'span',state+(a.state==='active'?' · '+q:a.trigger_price!==null?' · '+a.trigger_price:'')+(a.triggered_at?' · '+new Date(a.triggered_at).toLocaleString(fa?'fa-IR':'en-US'):''),'cp-muted'));
          const bar=element(doc,'div',undefined,'cp-row');
          const cmd=(operation:'cancel'|'delete'|'read',text:string)=>{const b=element(doc,'button',text,'cp-button');b.disabled=busy;b.onclick=async()=>{if(busy)return;busy=true;try{await cloud.updateAlert(a.id,operation);await refresh();}catch(e){error=e instanceof CloudError?e.code:'REQUEST_FAILED';}finally{busy=false;render();}};bar.append(b);};
          if(a.state==='active')cmd('cancel',tr('Cancel','لغو'));
          else {if(a.state==='triggered'&&a.read_at===null)cmd('read',tr('Mark read','خوانده شد'));cmd('delete',tr('Delete','حذف'));}
          item.append(bar);entries.append(item);
        }
        root.append(entries);
      };
      const stop=()=>{if(timer){clearInterval(timer);timer=null;}};
      const off=ctx.panels.onDidChange(()=>{if(ctx.panels.openId()==='chartise-server-alerts'){void refresh();if(!timer)timer=setInterval(()=>void refresh(),15000);}else stop();});
      render();if(ctx.panels.openId()==='chartise-server-alerts'){void refresh();timer=setInterval(()=>void refresh(),15000);}
      return {onOpen(){void refresh();},onChart(){render();},destroy(){disposed=true;stop();off();}};
    }
  });
}
