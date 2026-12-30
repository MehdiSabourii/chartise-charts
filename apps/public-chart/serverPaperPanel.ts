import { registerIcon, svg16 } from '../../src/core/icons';
import { msg } from '../../src/core/i18n/message';
import { registerSidePanel } from '../../src/plugin';
import { ChartCloud,CloudError } from './cloud';
import type { ChartisePublicProvider } from './chartiseProvider';
import type { WorkspaceWidgetContext } from '../../src/workspace';
type State=Awaited<ReturnType<ChartCloud['paper']>>;
const format=(v:number|null|undefined)=>v==null||!Number.isFinite(v)?'—':v.toLocaleString('en-US',{maximumFractionDigits:4});
function commandId(){
  const bytes=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
}
export function registerServerPaperPanel(cloud:ChartCloud,provider:ChartisePublicProvider,isEmbed:boolean,sharedPreview:boolean){
  if(!cloud.userId||isEmbed||sharedPreview)return;
  registerIcon('chartise-server-paper',svg16('<rect x="2" y="4" width="12" height="9" rx="1"/><path d="M2 7h12M5 10h3M10 10h2M6 4V2h4v2"/>'));
  registerSidePanel({
    id:'chartise-server-paper',title:msg('chartise.serverPaper.title','Server Paper Trading'),icon:'chartise-server-paper',order:19,width:380,minWidth:300,maxWidth:560,resizable:true,
    mount(ctx,body){
      const doc=body.ownerDocument,root=doc.createElement('section');root.className='cp-panel';root.style.overflowY='auto';body.replaceChildren(root);
      let state:State|null=null,disposed=false,busy=false,error='',timer:ReturnType<typeof setInterval>|null=null,seq=0;
      let orderType='market',quantity='1',trigger='',stopLoss='',takeProfit='',fee='0',balance='10000',leverage='10',resetFormDirty=false;
      let uncertain:Record<string,unknown>|null=null;
      const tr=(en:string,fa:string)=>ctx.i18n.direction==='rtl'?fa:en;
      const replay=(ctx as WorkspaceWidgetContext).replay;
      const isInputFocused=()=>root.contains(doc.activeElement)&&['INPUT','SELECT','TEXTAREA'].includes(doc.activeElement?.tagName??'');
      const refresh=async()=>{
        if(disposed||busy||replay.state.active)return;if(isInputFocused())return;const id=++seq;
        try{
          const data=await cloud.paper();
          if(disposed||seq!==id)return;
          state=data;error='';
          // CHUI-15: Hydrate reset form defaults from actual server account state until edited.
          if(!resetFormDirty&&data?.account){
            if((data.account as any).initialBalance!=null)balance=String((data.account as any).initialBalance);
            if((data.account as any).leverage!=null)leverage=String((data.account as any).leverage);
          }
          // CHUI-16: Never destroy active input focus when a late fetch resolves.
          if(!isInputFocused())render();
        }
        catch(e){if(disposed||seq!==id)return;error=e instanceof CloudError?e.code:'REQUEST_FAILED';if(!isInputFocused())render();}
      };
      const send=async(command:Record<string,unknown>,retry=false)=>{
        if(busy||!state||replay.state.active||(!retry&&uncertain))return;
        const payload=retry?command:{...command,version:state.version,commandId:commandId()};
        busy=true;seq++;error='';render();
        try{state=await cloud.paperCommand(payload);uncertain=null;}
        catch(e){
          error=e instanceof CloudError?e.code:'REQUEST_UNCERTAIN';
          // If the request might have executed, keep the same id for a safe retry.
          if(!(e instanceof CloudError)||e.status>=500&&!['FRESH_QUOTE_REQUIRED','MARKET_UNAVAILABLE','SYMBOL_CAPACITY','PAPER_CAPACITY','IDENTITY_UNAVAILABLE'].includes(e.code))uncertain=payload;
          else {uncertain=null;try{state=await cloud.paper();}catch{/* do not fabricate results */}}
        }finally{busy=false;render();}
      };
      function render(){
        if(disposed)return;root.replaceChildren();
        const el=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string,cls?:string)=>{const x=doc.createElement(tag);if(text!==undefined)x.textContent=text;if(cls)x.className=cls;return x;};
        const note=el('div',tr('Shared virtual USD account. Server checks fresh reference bid/ask quotes and persists orders when the page is closed. No real trades; execution is sampled, not tick-by-tick.','حساب مجازی دلاری مشترک؛ سرور مظنه خرید و فروش معتبر را بررسی کرده و با بسته‌شدن صفحه سفارش‌ها را نگه می‌دارد. معامله واقعی نیست؛ اجرا نمونه‌برداری‌شده است، نه تیک‌به‌تیک.'),'cp-muted');root.append(note);
        if(replay.state.active){root.append(el('div',tr('Server account controls are disabled during replay; existing server orders still run on live data. Use local replay for historical trading.','در ریپلی کنترل حساب سروری غیرفعال است؛ سفارش‌های سروری موجود همچنان با داده زنده اجرا می‌شوند. برای معامله تاریخی از ریپلی محلی استفاده کنید.'),'cp-muted'));return;}
        const status=el('div',error?tr('Service: ','سرویس: ')+error:busy?tr('Processing…','در حال پردازش…'):'','cp-muted');status.setAttribute('role','status');root.append(status);
        const button=(text:string,action:()=>void,disabled=false)=>{const b=el('button',text,'cp-button');b.disabled=busy||disabled;b.onclick=action;return b;};
        if(!state){root.append(button(tr('Load account','دریافت حساب'),()=>void refresh()));return;}
        const {account:a,metrics:m}=state,metrics=el('div',undefined,'cp-grid');
        for(const [key,value] of [[tr('Balance','موجودی'),m.balance],[tr('Equity','ارزش حساب'),m.equity],[tr('Free margin','مارجین آزاد'),m.freeMargin],[tr('Used margin','مارجین مصرفی'),m.usedMargin],[tr('Open P/L','سود/زیان باز'),m.unrealized],[tr('Realized P/L','سود/زیان تحقق‌یافته'),m.realized]] as const){
          const box=el('div',undefined,'cp-section');box.append(el('small',key,'cp-muted'),el('strong',format(value)));metrics.append(box);
        }root.append(metrics);
        if(uncertain){root.append(button(tr('Retry uncertain request safely','تلاش مجدد امن سفارش نامشخص'),()=>void send(uncertain!,true)));return;}
        root.append(el('strong',tr('New order · ','سفارش جدید · ')+provider.resolveAlias(ctx.symbol)));
        const fields=el('div',undefined,'cp-grid');
        const type=el('select',undefined,'cp-select');type.setAttribute('aria-label',tr('Order type','نوع سفارش'));
        for(const [v,t] of [['market',tr('Market','بازار')],['limit',tr('Limit','محدود')],['stop',tr('Stop','توقف')]]){const opt=el('option',t);opt.value=v!;type.append(opt);}type.value=orderType;type.onchange=()=>{orderType=type.value;render();};fields.append(type);
        const input=(name:string,value:string,set:(x:string)=>void,placeholder?:string)=>{const wrap=el('label',undefined,'cp-section');wrap.append(el('small',name,'cp-muted'));const i=el('input',undefined,'cp-input');i.type='number';i.step='any';i.value=value;i.placeholder=placeholder??'';i.setAttribute('aria-label',name);i.oninput=()=>set(i.value);wrap.append(i);return wrap;};
        fields.append(input(tr('Quantity (units)','حجم (واحد)'),quantity,x=>quantity=x),input(tr('Commission (bps)','کارمزد (bps)'),fee,x=>fee=x));
        if(orderType!=='market')fields.append(input(tr('Trigger price','قیمت فعال‌سازی'),trigger,x=>trigger=x));
        fields.append(input(tr('Stop loss','حد ضرر'),stopLoss,x=>stopLoss=x),input(tr('Take profit','حد سود'),takeProfit,x=>takeProfit=x));root.append(fields);
        const actions=el('div',undefined,'cp-row');
        const place=(side:'long'|'short')=>void send({action:'open',symbol:provider.resolveAlias(ctx.symbol),side,type:orderType,quantity:Number(quantity),triggerPrice:orderType==='market'?null:Number(trigger),feeBps:Number(fee),stopLoss:stopLoss===''?null:Number(stopLoss),takeProfit:takeProfit===''?null:Number(takeProfit)});
        actions.append(button(tr('Buy / Long','خرید / لانگ'),()=>place('long')),button(tr('Sell / Short','فروش / شورت'),()=>place('short')));root.append(actions);
        const list=el('section',undefined,'cp-section');list.append(el('strong',tr('Open positions','موقعیت‌های باز')));
        for(const p of a.positions){const brackets=[p.stopLoss!=null?'SL '+format(p.stopLoss):'',p.takeProfit!=null?'TP '+format(p.takeProfit):''].filter(Boolean).join(' · ');const row=el('div',undefined,'cp-item');row.append(el('span',p.side.toUpperCase()+' '+p.symbol+' · '+format(p.quantity)+' @ '+format(p.entryPrice)+(brackets?' · '+brackets:'')),button(tr('Close','بستن'),()=>void send({action:'close',orderId:p.id})));list.append(row);}
        if(!a.positions.length)list.append(el('span',tr('No positions','بدون موقعیت'),'cp-muted'));
        list.append(el('strong',tr('Pending orders','سفارش‌های در انتظار')));
        for(const p of a.pending){const row=el('div',undefined,'cp-item');row.append(el('span',p.type.toUpperCase()+' '+p.side+' '+p.symbol+' @ '+format(p.triggerPrice)),button(tr('Cancel','لغو'),()=>void send({action:'cancel',orderId:p.id})));list.append(row);}
        if(!a.pending.length)list.append(el('span',tr('No pending orders','بدون سفارش معلق'),'cp-muted'));
        list.append(el('strong',a.history.length>100?tr(`Closed trades (showing 100 of ${a.history.length})`,`معاملات بسته‌شده (نمایش ۱۰۰ از ${a.history.length})`):tr('Closed trades','معاملات بسته‌شده')+' ('+a.history.length+')'));
        for(const p of a.history.slice(0,100)){const row=el('div',undefined,'cp-item');row.append(el('span',p.side.toUpperCase()+' '+p.symbol+' · '+format(p.quantity)+' · '+format(p.entryPrice)+' → '+format(p.exitPrice)+' · '+p.reason),el('strong',(p.pnl>=0?'+':'')+format(p.pnl)));list.append(row);}
        root.append(list);
        if(a.history.length)root.append(button(tr('Export full history','دانلود تمام تاریخچه'),()=>{
          const href=URL.createObjectURL(new Blob([JSON.stringify(a.history,null,2)],{type:'application/json'}));const link=el('a');link.href=href;link.download='chartise-server-paper-history.json';link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
        }));
        const settings=el('div',undefined,'cp-grid');settings.append(input(tr('Initial balance','موجودی اولیه'),balance,x=>{resetFormDirty=true;balance=x;}),input(tr('Leverage','اهرم'),leverage,x=>{resetFormDirty=true;leverage=x;}));root.append(settings);
        root.append(button(tr('Reset virtual account','بازنشانی حساب مجازی'),()=>{if(confirm(tr('Reset balance and delete all virtual orders and history?','موجودی، سفارش‌ها و تاریخچه مجازی پاک شوند؟')))void send({action:'reset',initialBalance:Number(balance),leverage:Number(leverage),confirm:true});}));
      }
      const stop=()=>{if(timer){clearInterval(timer);timer=null;}};
      const off=ctx.panels.onDidChange(()=>{if(ctx.panels.openId()==='chartise-server-paper'){void refresh();if(!timer)timer=setInterval(()=>void refresh(),15000);}else stop();});
      const replayOff=replay.on('replay:start',render),endOff=replay.on('replay:end',()=>{render();void refresh();});
      render();if(ctx.panels.openId()==='chartise-server-paper'){void refresh();timer=setInterval(()=>void refresh(),15000);}
      return {onOpen(){void refresh();},onChart(){render();},destroy(){disposed=true;stop();off();replayOff();endOff();}};
    }
  });
}
