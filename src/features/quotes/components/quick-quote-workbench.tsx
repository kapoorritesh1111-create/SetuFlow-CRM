'use client';

import { useMemo, useState, useTransition } from 'react';
import { convertQuickQuoteDraft } from '@/features/quotes/server/quick-quote-conversion-actions';
import { findQuickQuoteCustomer, listQuickQuoteEstimates, saveQuickQuoteEstimate } from '@/features/quotes/server/quick-quote-estimate-actions';
import { previewPackagingPricingV5 } from '@/features/packaging/server/pricing-v5-actions';
import { previewPackagingFramePricingV5 } from '@/features/packaging/server/pricing-v5-frame-actions';
import { previewStarkLabelQuote } from '@/features/packaging/server/stark-label-quote-actions';
import { STARK_LABEL_WORKBOOK_SEED } from '@/lib/packaging-pricing-v5/stark-label-workbook';

type Result = { quantity:number; unit:number; total:number; currency:string; weight:number|null; perKg:number|null; minimumOrder?:boolean };
type Props = { sup:any; frame:any; manualFamilies:any[] };
const LADDER=[1000,2000,3000,5000,10000,20000,30000,50000];
const money=(n:number,c='INR')=>new Intl.NumberFormat('en-IN',{style:'currency',currency:c,maximumFractionDigits:2}).format(n);

export default function QuickQuoteWorkbench({sup,frame,manualFamilies}:Props){
  const [mode,setMode]=useState('');
  const [templateId,setTemplateId]=useState('');
  const [sizeId,setSizeId]=useState('');
  const [custom,setCustom]=useState(false);
  const [defaultWidth,setDefaultWidth]=useState('150'),[defaultHeight,setDefaultHeight]=useState('220'),[gusset,setGusset]=useState('50');
  const [finishedPouchWidth,setFinishedPouchWidth]=useState('');
  const [finishedPouchHeight,setFinishedPouchHeight]=useState('');
  const [constructionId,setConstructionId]=useState('');
  const [qty,setQty]=useState('5000');
  const [quantityUnit,setQuantityUnit]=useState<'kg'|'pcs'>('pcs');
  const [print,setPrint]=useState<'CMYK'|'CMYKW'>('CMYKW');
  const [bottom,setBottom]=useState<'solid_unregistered'|'registered_artwork'>('solid_unregistered');
  const [extras,setExtras]=useState<string[]>([]);
  const [spotUvEnabled,setSpotUvEnabled]=useState(false);
  const [spotUvAmount,setSpotUvAmount]=useState('');
  const [pricedRows,setRows]=useState<Result[]>([]);
  const [pricedFrameKey,setPricedFrameKey]=useState('');
  const [selected,setSelected]=useState(0);
  const [error,setError]=useState('');
  const [pending,start]=useTransition();
  const [manualPrice,setManualPrice]=useState('');
  const [labelCode,setLabelCode]=useState('SPPL1');
  const [labelSheet1,setLabelSheet1]=useState<any>(null);
  const [frameMinRun,setFrameMinRun]=useState<number|null>(null);
  const [newCompany,setNewCompany]=useState('');
  const [newPhone,setNewPhone]=useState('');
  const [newEmail,setNewEmail]=useState('');
  const [convertError,setConvertError]=useState('');
  const [customerTerm,setCustomerTerm]=useState('');
  const [customerMatches,setCustomerMatches]=useState<any[]>([]);
  const [customerLookupError,setCustomerLookupError]=useState('');
  const [selectedLeadId,setSelectedLeadId]=useState('');
  const [draftId,setDraftId]=useState('');
  const [savedBasketFingerprint,setSavedBasketFingerprint]=useState('');
  const [draftLabel,setDraftLabel]=useState('Call estimate');
  const [draftStatus,setDraftStatus]=useState('');
  const [savedDrafts,setSavedDrafts]=useState<any[]>([]);
  const [basket,setBasket]=useState<any[]>([]);

  const all=[...(sup?.families??[]).map((f:any)=>({id:'sup:'+f.id,label:f.name,kind:'sup',templateId:sup.templates?.[0]?.id})),
    ...(frame?.templates??[]).map((t:any)=>({id:'frame:'+t.id,label:t.supply_label??t.name,kind:'frame',templateId:t.id})),
    ...manualFamilies.map((f:any)=>({id:(f.slug==='labels'?'label:':'manual:')+f.id,label:f.name,kind:f.slug==='labels'?'label':'manual',templateId:''}))];
  const chosen=all.find(f=>f.id===mode)??null;
  const frameTemplate=(frame?.templates??[]).find((t:any)=>String(t.id)===String(templateId))??null;
  const isFrameRoll=chosen?.kind==='frame'&&String(frameTemplate?.supply_form??'').endsWith('_roll');
  // The frame engine expects finished dimensions for pouches, not laminate dimensions.
  // Keep them separate so values entered for a roll cannot be reused as a finished pouch size.
  const isFramePouch=chosen?.kind==='frame'&&String(frameTemplate?.supply_form??'').endsWith('_pouch');
  const width=isFramePouch?finishedPouchWidth:defaultWidth;
  const height=isFramePouch?finishedPouchHeight:defaultHeight;
  const setWidth=isFramePouch?setFinishedPouchWidth:setDefaultWidth;
  const setHeight=isFramePouch?setFinishedPouchHeight:setDefaultHeight;
  const sizes=sup?.sizes??[];
  const size=sizes.find((s:any)=>String(s.id)===sizeId)??sizes[0];
  const constructions=chosen?.kind==='frame'?frameTemplate?.constructions??[]:(sup?.constructions??[]).filter((c:any)=>{
    if(custom)return true;
    const allowed=size?.allowed_pe_microns??[];
    return allowed.includes(Number(c.pe_micron));
  });
  const construction=constructions.find((c:any)=>String(c.id)===constructionId)??constructions[0];
  const frameKey=JSON.stringify([templateId,construction?.id,width,height,print,qty,quantityUnit,extras]);
  const rows=chosen?.kind==='frame'&&pricedFrameKey!==frameKey?[]:pricedRows;
  const minimumOrder=rows.some(r=>r.minimumOrder);
  const requestedRow=rows.find((row,i)=>!row.minimumOrder&&(isFrameRoll?i===0:row.quantity===Number(qty)));
  // Mirror the canonical V5 Sales configurator: only conditional gusset routing
  // offers an actual choice. Required modes are resolved from size metadata.
  const askBottomPrint=chosen?.kind==='sup'
    && size?.bottom_registration_mode==='optional'
    && size?.gusset_production_mode==='conditional';
  const resolvedBottom=askBottomPrint?bottom:
    size?.bottom_registration_mode==='required_registered'?'registered_artwork':
    size?.bottom_registration_mode==='required_unregistered'?'solid_unregistered':undefined;
  const supEngineCharges=(sup?.charges??[]).filter((c:any)=>c.pricing_mode!=='manual');
  const manualSpotUv=(sup?.charges??[]).find((c:any)=>c.code==='EXTRA_SPOT_UV'&&c.pricing_mode==='manual');
  const allowedExtras=chosen?.kind==='sup'?supEngineCharges:chosen?.kind==='frame' && frameTemplate?.supply_form==='three_side_seal_pouch'?[{code:'EXTRA_ZIPPER',name:'Zipper'}]:[];
  const currentExtras=extras.filter(code=>allowedExtras.some((charge:any)=>charge.code===code));
  const manualQuoteCharges=chosen?.kind==='sup'&&spotUvEnabled&&Number(spotUvAmount)>0?[{code:'EXTRA_SPOT_UV' as const,amount:Number(spotUvAmount),note:'Manual Spot UV charge.'}]:[];
  const rules=size?.quantity_rules??{};
  const quantities=useMemo(()=>{
    const input=Math.floor(Number(qty));
    const candidates=chosen?.kind==='sup' && !custom && rules.allowed_quantities?.length
      ? rules.allowed_quantities.map(Number):LADDER;
    return [...new Set([...candidates,input])].filter(n=>Number.isInteger(n)&&n>0
      &&(chosen?.kind!=='sup'||custom||(!rules.allowed_quantities?.length||rules.allowed_quantities.map(Number).includes(n)))
      &&(chosen?.kind!=='sup'||custom||!rules.blocked_quantities?.map(Number).includes(n)))
      .sort((a,b)=>a-b);
  },[qty,mode,custom,JSON.stringify(rules)]);
  function choose(id:string){
    const option=all.find(o=>o.id===id);
    setMode(id);setTemplateId(option?.templateId??'');setSizeId(sizes[0]?.id??'');
    setConstructionId('');setCustom(false);setLabelSheet1(null);setFrameMinRun(null);setRows([]);setSelected(0);setError('');setExtras([]);setSpotUvEnabled(false);setSpotUvAmount('');
    const selectedFrame=(frame?.templates??[]).find((t:any)=>String(t.id)===String(option?.templateId));
    const roll=option?.kind==='frame'&&String(selectedFrame?.supply_form??'').endsWith('_roll');
    setQuantityUnit(roll?'kg':'pcs');setQty(roll?'30':'5000');
  }
  function calculate(){
    setError('');setRows([]);setSelected(0);
    if(!chosen)return setError('Choose a service family.');
    if(chosen.kind==='manual')return setError('This family uses manual pricing. Enter an approved unit price instead.');
    if(chosen.kind==='label'){
      start(async()=>{
        const res:any=await previewStarkLabelQuote({code:labelCode,width_mm:Number(width),height_mm:Number(height),quantity:Number(qty)});
        if(!res.ok||!res.result){setError(res.error??'Label price unavailable.');return;}
        const x=res.result;
        setLabelSheet1(x);
        setRows((x.sheet1_tiers??[]).map((tier:any)=>({quantity:Number(tier.quantity),unit:Number(tier.unit_price),total:Number(tier.total),currency:'INR',weight:null,perKg:null})));
        setSelected(Number(x.sheet1_tiers?.find((t:any)=>Number(t.quantity)>=Number(qty))?.quantity??x.sheet1_tiers?.[4]?.quantity??x.produced_quantity));
      });return;
    }
    if(!construction?.id)return setError('Choose an available construction.');
    if(spotUvEnabled&&(!Number.isFinite(Number(spotUvAmount))||Number(spotUvAmount)<=0))return setError('Enter a valid approved Spot UV amount.');
    if(!Number.isFinite(Number(qty))||Number(qty)<=0)return setError('Enter a positive requested quantity.');
    if(quantityUnit==='pcs'&&!Number.isInteger(Number(qty)))return setError('PCS quantity must be a whole number.');
    if(chosen.kind!=='frame'&&!quantities.includes(Number(qty)))return setError('Requested quantity is not permitted for this size.');
    if(![width,height].every(value=>Number.isFinite(Number(value))&&Number(value)>0))return setError(isFramePouch?'Enter the finished pouch width and height in millimetres.':'Dimensions must be greater than zero.');
    start(async()=>{
      const found:Result[]=[];
      let requestedPieces=Number(qty);
      if(isFrameRoll&&quantityUnit==='kg'){
        // Use the engine's finished laminate GSM/open-web geometry to convert KG to piece-equivalent.
        // The production minimum is still enforced by the server for the converted quantity.
        const probe:any=await previewPackagingFramePricingV5({templateId,input:{
          supply_form:frameTemplate?.supply_form,width_mm:Number(width),height_mm:Number(height),
          construction_id:construction.id,print,quantity:10000,commercial_bucket:null,selected_charge_codes:extras,
        }});
        const kgPerPiece=Number(probe.result?.roll_weight?.finished_weight_kg??0)/10000;
        if(!Number.isFinite(kgPerPiece)||kgPerPiece<=0){setError(probe.error??'Cannot calculate finished laminate weight for KG input.');return;}
        requestedPieces=Math.ceil(Number(qty)/kgPerPiece);
      }
      if(chosen.kind==='frame'){
        const response:any=await previewPackagingFramePricingV5({templateId,input:{
          supply_form:frameTemplate?.supply_form,width_mm:Number(width),height_mm:Number(height),
          construction_id:construction.id,print,quantity:requestedPieces,commercial_bucket:null,selected_charge_codes:extras,
        }});
        const r=response.result;
        setFrameMinRun(r?.smart_moq?.minimum_run_length_m??null);
        setPricedFrameKey(frameKey);
        if(!response.ok||!r?.selling_price){
          const moq=r?.smart_moq;
          if(!response.ok&&moq?.below_minimum===true&&Array.isArray(moq.options)){
            const option=moq.options.find((item:any)=>item?.label==='Minimum order'
              &&Number.isSafeInteger(item.quantity)&&item.quantity>requestedPieces
              &&Number(item.run_length_m)>=Number(moq.minimum_run_length_m)
              &&Number.isFinite(item.unit_price)&&item.unit_price>0
              &&Number.isFinite(item.product_total)&&item.product_total>0
              &&(!isFrameRoll||(Number.isFinite(item.finished_weight_kg)&&item.finished_weight_kg>0
                &&Number.isFinite(item.price_per_kg)&&item.price_per_kg>0)));
            if(option){
              setRows([{quantity:option.quantity,unit:option.unit_price,total:option.product_total,
                currency:String(r.selling_price?.currency??'INR'),weight:option.finished_weight_kg??null,
                perKg:option.price_per_kg??null,minimumOrder:true}]);
              setError(`Requested quantity is below the ${moq.minimum_run_length_m} m minimum run and cannot be quoted. Select the priced minimum order below to continue.`);
              return;
            }
          }
          setError(response.error??'No valid prices returned for these specifications.');
          return;
        }
        const base:Result={quantity:requestedPieces,unit:Number(r.selling_price.unit_price),total:Number(r.selling_price.product_total),
          currency:String(r.selling_price.currency??'INR'),weight:r.roll_weight?.finished_weight_kg??null,perKg:r.roll_weight?.price_per_kg??null};
        const alternatives:Result[]=(r.suggested_quantities??[]).map((s:any)=>({
          quantity:Number(s.quantity),unit:Number(s.unit_price),total:Number(s.product_total),currency:base.currency,
          weight:s.finished_weight_kg??null,perKg:s.price_per_kg??null,
        }));
        setRows([base,...alternatives]);setSelected(requestedPieces);
        return;
      }
      for(const n of quantities){
        const response:any=await previewPackagingPricingV5({templateId,input:{
          size_profile_id:size?.id,custom_size:custom?{width_mm:Number(width),height_mm:Number(height),bottom_gusset_each_mm:Number(gusset)}:null,
          construction_id:construction.id,print,quantity:n,bottom_print_mode:resolvedBottom,selected_charge_codes:currentExtras,manual_quote_charges:manualQuoteCharges,
        }});
        if(response.ok&&response.result?.selling_price){
          const r=response.result;
          found.push({quantity:n,unit:Number(r.selling_price.unit_price),total:Number(r.selling_price.product_total),
            currency:String(r.selling_price.currency??'INR'),weight:r.roll_weight?.finished_weight_kg??null,perKg:r.roll_weight?.price_per_kg??null});
        }
      }
      setRows(found);setSelected(found.findIndex(r=>r.quantity===requestedPieces)>=0?requestedPieces:found[0]?.quantity??0);
      if(!found.length)setError('No valid prices returned for these specifications. Check MOQ and published construction rules.');

    });
  }
  function addLine(){
    if(!chosen)return;
    const r=chosen.kind==='manual'
      ?{quantity:Number(qty),unit:Number(manualPrice),total:Number(qty)*Number(manualPrice),currency:'INR'}
      :rows.find(r=>r.quantity===selected);
    if(!r||!(r.unit>0)||!(r.quantity>0))return setError('Calculate or enter an approved price first.');
    const input=chosen.kind==='sup'?{size_profile_id:size?.id,custom_size:custom?{width_mm:Number(width),height_mm:Number(height),bottom_gusset_each_mm:Number(gusset)}:null,construction_id:construction?.id,print,quantity:r.quantity,bottom_print_mode:resolvedBottom,selected_charge_codes:currentExtras,manual_quote_charges:manualQuoteCharges}:chosen.kind==='frame'?{supply_form:frameTemplate?.supply_form,width_mm:Number(width),height_mm:Number(height),construction_id:construction?.id,print,quantity:r.quantity,commercial_bucket:null,selected_charge_codes:extras}:chosen.kind==='label'?{code:labelCode,width_mm:Number(width),height_mm:Number(height),quantity:r.quantity}:null;
    setBasket(b=>[...b,{name:chosen.label,quantity:r.quantity,price:r.unit,currency:r.currency,engine:chosen.kind,templateId:templateId||null,familyId:chosen.kind==='frame'?String(frameTemplate?.family_id??''):chosen.id.split(':')[1],input,notes:chosen.kind==='sup'
      ?(custom?`Custom ${width} x ${height} mm`:`Size ${size?.name??''}`)+` · ${construction?.name??''}`
      :chosen.kind==='frame'?`${width} x ${height} mm · ${construction?.name??''}${isFrameRoll?' · '+Number('weight' in r ? r.weight??0 : 0).toFixed(2)+' kg finished roll':''}`:chosen.kind==='label'?`${width} x ${height} mm · ${labelCode} · workbook-priced`:'Manual price · requires formal quote approval'}]);
    setRows([]);setError('');
  }
  function convertDraft(){
    if(basket.some(item=>item.engine==='manual')){setConvertError('Manual-price lines require the governed quotation builder for customer conversion.');return;}
    if(JSON.stringify(basket)!==savedBasketFingerprint){setConvertError('Estimate changed: save it again before conversion.');return;}
    if(!draftId){setConvertError('Save the estimate first.');return;}
    start(async()=>{
      const result=await convertQuickQuoteDraft({estimateId:draftId,existingLeadId:selectedLeadId||undefined,companyName:newCompany,phone:newPhone,email:newEmail});
      if(!result.ok){setConvertError(result.error??'Conversion failed.');return;}
      window.location.assign('/leads/'+result.leadId+'/quote?quoteId='+result.quoteId);
    });
  }
  function lookupCustomers(){
    setCustomerLookupError('');setCustomerMatches([]);setSelectedLeadId('');
    start(async()=>{
      const response=await findQuickQuoteCustomer(customerTerm);
      if(!response.ok){setCustomerLookupError(response.error??'Unable to search customers.');return;}
      setCustomerMatches(response.customers??[]);
      if(!response.customers?.length)setCustomerLookupError('No matching existing buyer leads.');
    });
  }
  function saveDraft(){
    setDraftStatus('');
    start(async()=>{
      const result=await saveQuickQuoteEstimate({id:draftId||undefined,items:basket,label:draftLabel});
      if(!result.ok){setDraftStatus(result.error??'Save failed.');return;}
      setDraftId(result.id??'');setSavedBasketFingerprint(JSON.stringify(basket));setDraftStatus('Internal estimate saved securely.');
    });
  }
  function loadDrafts(){
    setDraftStatus('');
    start(async()=>{
      const result=await listQuickQuoteEstimates();
      if(!result.ok){setDraftStatus(result.error??'Could not load drafts.');return;}
      setSavedDrafts(result.estimates);
      if(!result.estimates.length)setDraftStatus('No saved estimates found.');
    });
  }
  const field='min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-white';
  return <div className="space-y-5">
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <h2 className="mb-3 text-lg font-bold text-slate-900 dark:text-white">1. Choose product or service</h2>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {all.map(f=><button key={f.id} onClick={()=>choose(f.id)} className={'min-h-12 rounded-xl border px-3 py-3 text-left text-sm font-semibold '+(mode===f.id?'border-blue-700 bg-blue-50 text-blue-900':'border-slate-200 bg-slate-50 text-slate-800')}>{f.label}</button>)}
      </div>
      {!all.length?<p className="mt-3 text-sm text-amber-700">No published, quotable pricing/service families are available for this workspace.</p>:null}
    </section>
    {chosen?<section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <h2 className="mb-3 text-lg font-bold text-slate-900 dark:text-white">2. Configure specifications</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {chosen.kind==='sup'?<label className="text-sm font-medium">Size<select className={field} value={size?.id??''} onChange={e=>{setSizeId(e.target.value);setRows([]);setConstructionId('')}}>{sizes.map((s:any)=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>:null}
        {chosen.kind==='sup'?<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={custom} onChange={e=>{setCustom(e.target.checked);setRows([])}}/>Custom size</label>:null}
        {(chosen.kind!=='sup'||custom)?<>
          <label className="text-sm">{isFramePouch?'Finished pouch width (mm)':chosen.kind==='frame'?'Open web width (mm)':'Width (mm)'}<input className={field} inputMode="decimal" value={width} onChange={e=>setWidth(e.target.value)}/></label>
          <label className="text-sm">{isFramePouch?'Finished pouch height (mm)':chosen.kind==='frame'?'Repeat length (mm)':'Height (mm)'}<input className={field} inputMode="decimal" value={height} onChange={e=>setHeight(e.target.value)}/></label>
          {isFramePouch?<p className="sm:col-span-2 text-xs text-slate-600 dark:text-slate-300">Enter the dimensions of the finished pouch. Open laminate width and repeat length are calculated automatically.</p>:null}
          {chosen.kind==='sup'?<label className="text-sm">Bottom gusset each (mm)<input className={field} inputMode="decimal" value={gusset} onChange={e=>setGusset(e.target.value)}/></label>:null}
        </>:null}
        {chosen.kind!=='manual'&&chosen.kind!=='label'?<>
          <label className="text-sm">Construction<select className={field} value={construction?.id??''} onChange={e=>{setConstructionId(e.target.value);setRows([])}}>{constructions.map((c:any)=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="text-sm">Print<select className={field} value={print} onChange={e=>setPrint(e.target.value as any)}><option value="CMYK">CMYK</option><option value="CMYKW">CMYK + White</option></select></label>
          {askBottomPrint?<label className="text-sm">Bottom print<select className={field} value={bottom} onChange={e=>setBottom(e.target.value as any)}><option value="solid_unregistered">Solid / unregistered</option><option value="registered_artwork">Registered / artwork</option></select></label>:null}
          <div className="sm:col-span-2"><p className="mb-2 text-sm font-medium">Add-ons (optional)</p>{allowedExtras.map((x:any)=><label key={x.code} className="mr-4 inline-flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={extras.includes(x.code)} onChange={e=>{setExtras(v=>e.target.checked?[...v,x.code]:v.filter(c=>c!==x.code));setRows([])}}/>{x.name}</label>)}{chosen.kind==='sup'&&manualSpotUv?<div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={spotUvEnabled} onChange={e=>{setSpotUvEnabled(e.target.checked);setRows([]);if(!e.target.checked)setSpotUvAmount('')}}/>Spot UV — manual approved rate</label>{spotUvEnabled?<label className="mt-2 block text-sm">Spot UV total charge (INR)<input className={field} inputMode="decimal" value={spotUvAmount} onChange={e=>{setSpotUvAmount(e.target.value);setRows([])}}/></label>:null}</div>:null}</div>
        </>:null}
        <label className="text-sm">Requested quantity ({isFrameRoll?quantityUnit.toUpperCase():'PCS'})<div className="flex gap-2"><input className={field} inputMode={quantityUnit==='kg'?'decimal':'numeric'} value={qty} onChange={e=>{setQty(e.target.value);setRows([])}}/>{isFrameRoll?<select aria-label="Quantity unit" className={field+' max-w-24'} value={quantityUnit} onChange={e=>{setQuantityUnit(e.target.value as 'kg'|'pcs');setRows([]);setSelected(0);setError('')}}><option value="kg">KG</option><option value="pcs">PCS</option></select>:null}</div></label>
        {chosen.kind==='label'?<label className="text-sm">Material and finish<select className={field} value={labelCode} onChange={e=>{setLabelCode(e.target.value);setRows([])}}>{STARK_LABEL_WORKBOOK_SEED.map(x=><option key={x.code} value={x.code}>{x.code} · {x.specification}</option>)}</select></label>:null}
        {chosen.kind==='frame'?<p className="sm:col-span-2 text-xs font-semibold text-slate-600">Minimum manufacturing run: {frameMinRun??250} metres. Quantities below this run length cannot be quoted.</p>:null}
        {chosen.kind==='manual'?<label className="text-sm">Approved unit price (INR)<input className={field} inputMode="decimal" value={manualPrice} onChange={e=>setManualPrice(e.target.value)}/></label>:null}
      </div>
      {chosen.kind==='label'&&labelSheet1?<div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-slate-800">
        <p className="font-bold">Sheet1 production layout</p>
        <p>{labelSheet1.ups_machine_width} across × {labelSheet1.ups_machine_length} along = {labelSheet1.labels_per_frame} labels/frame</p>
        <p>3 mm bleed · 320 × 980 mm frame · MOQ {Number(labelSheet1.moq_labels).toLocaleString('en-IN')} labels</p>
        <p className="mt-1 text-xs">Prices below follow Sheet1 Q1–Q5 quantity breaks, calculated using the selected specification's frame prices.</p>
      </div>:null}
      <button disabled={pending} onClick={chosen.kind==='manual'?addLine:calculate} className="mt-4 min-h-12 w-full rounded-xl bg-blue-700 px-4 py-3 font-bold text-white disabled:opacity-50">{pending?'Calculating valid quantities…':chosen.kind==='manual'?'Add Manual Estimate':chosen.kind==='label'?'Calculate Label Price':'Calculate All Valid Prices'}</button>
      {error?<p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>:null}
    </section>:null}
    {rows.length>0?<section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <h2 className="text-lg font-bold">3. Compare all valid quantity prices</h2>
      <p className="mb-3 text-xs text-slate-600">{minimumOrder?'Only the priced minimum order is shown. Your requested quantity has not been added.':'Requested quantity and valid engine-calculated alternatives appear. Frame-family alternatives offer genuine savings.'}</p>
      <div className="grid gap-2 sm:hidden" aria-label="Mobile quantity price comparison">
        {rows.map(r=>{
          const requested=requestedRow;
          const isRoll=isFrameRoll;
          const displayPrice=isRoll?r.perKg:r.unit;
          const requestedPrice=isRoll?requested?.perKg:requested?.unit;
          const saving=displayPrice!=null&&requestedPrice&&r.quantity>requested!.quantity&&requestedPrice>displayPrice
            ?Math.round((1-displayPrice/requestedPrice)*1000)/10:null;
          return <button type="button" key={r.quantity} onClick={()=>setSelected(r.quantity)} aria-pressed={selected===r.quantity} className={'w-full rounded-2xl border p-3 text-left transition '+(selected===r.quantity?'border-blue-600 bg-blue-50 text-blue-950':'border-slate-200 bg-white text-slate-800')}>
            <span className="flex items-center justify-between gap-2"><span className="text-sm font-bold">{isRoll?<>{r.weight==null?'Weight unavailable':r.weight.toLocaleString('en-IN',{maximumFractionDigits:2})+' kg'} · Est. {r.quantity.toLocaleString('en-IN')} units</>:<>{r.quantity.toLocaleString('en-IN')} pcs</>}{r.minimumOrder?' · Minimum order':r.quantity===requested?.quantity?' · Requested':''}</span><span className="text-xs font-semibold">{selected===r.quantity?'✓ Selected':'Select'}</span></span>
            <span className="mt-2 flex items-baseline justify-between gap-2"><span className="text-lg font-bold">{displayPrice==null?'Rate unavailable':<>{money(displayPrice,r.currency)} <span className="text-xs font-normal">{isRoll?'/kg':'/unit'}</span></>}</span>{saving!==null?<span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800">{saving}% lower unit price</span>:null}</span>
            <span className="mt-1 block text-xs">Total {money(r.total,r.currency)}{r.perKg&&!isRoll&&!isFramePouch?' · '+money(r.perKg,r.currency)+'/kg':''}</span>
          </button>;
        })}
      </div>
      <div className="hidden overflow-x-auto sm:block"><table className="w-full min-w-[480px] text-sm"><thead><tr className="border-b text-left"><th scope="col" className="p-2">{isFrameRoll?'Est. output (units)':'Quantity (pcs)'}</th>{isFrameRoll?<th scope="col" className="p-2">Finished weight (kg)</th>:null}<th scope="col" className="p-2">{isFrameRoll?'Rate per kg':'Unit price'}</th><th scope="col" className="p-2">Total</th><th className="p-2">Pick</th></tr></thead><tbody>{rows.map(r=><tr key={r.quantity} className={'border-b '+(selected===r.quantity?'bg-blue-50 text-blue-900':'')}><td className="p-2 font-semibold">{r.quantity.toLocaleString('en-IN')}{r.minimumOrder?' · Minimum order':r.quantity===requestedRow?.quantity?' · Requested':''}</td>{isFrameRoll?<td className="p-2">{r.weight==null?'—':r.weight.toLocaleString('en-IN',{maximumFractionDigits:2})}</td>:null}<td className="p-2">{isFrameRoll?(r.perKg?money(r.perKg,r.currency)+'/kg':'—'):money(r.unit,r.currency)}</td><td className="p-2">{money(r.total,r.currency)}</td><td className="p-2"><input aria-label={'Select '+r.quantity} type="radio" checked={selected===r.quantity} onChange={()=>setSelected(r.quantity)}/></td></tr>)}</tbody></table></div>
      <button disabled={pending||!rows.some(r=>r.quantity===selected)} onClick={addLine} className="mt-4 min-h-12 w-full rounded-xl bg-emerald-700 px-4 py-3 font-bold text-white disabled:opacity-50">Add Selected Price to Internal Basket</button>
    </section>:null}
    <section className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <h2 className="text-lg font-bold">4. Internal estimate basket ({basket.length})</h2>
      {basket.length?basket.map((b,i)=><div key={i} className="my-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"><div className="text-sm"><strong>{b.name}</strong><p>{b.notes}</p><p>{b.quantity.toLocaleString('en-IN')} × {money(b.price,b.currency)}</p></div><button onClick={()=>setBasket(v=>v.filter((_,n)=>i!==n))} className="min-h-11 rounded-lg border px-3 text-sm">Remove</button></div>):<p className="mt-2 text-sm text-slate-500">Add a priced product to begin. No lead or formal quote has been created.</p>}
      {basket.length?<p className="mt-3 text-sm font-bold">Total internal estimate: {money(basket.reduce((s,r)=>s+r.quantity*r.price,0))}</p>:null}
      <div className="mt-4 space-y-3 rounded-xl border border-slate-200 p-3">
        <label className="block text-sm">Internal estimate name<input className={field} value={draftLabel} maxLength={100} onChange={e=>setDraftLabel(e.target.value)}/></label>
        <div className="grid grid-cols-2 gap-2"><button disabled={pending||!basket.length} onClick={saveDraft} className="min-h-12 rounded-xl bg-blue-700 px-3 font-bold text-white disabled:opacity-50">Save Estimate</button><button disabled={pending} onClick={loadDrafts} className="min-h-12 rounded-xl border px-3 text-sm font-semibold">Resume Estimate</button></div>
        {draftStatus?<p role="status" className="text-sm">{draftStatus}</p>:null}
        {savedDrafts.length?<div className="space-y-2">{savedDrafts.map(d=><button key={d.id} onClick={()=>{setDraftId(d.id);setDraftLabel(d.label);setBasket(d.items);setSavedBasketFingerprint(JSON.stringify(d.items));setSavedDrafts([]);setRows([]);setDraftStatus('Saved estimate loaded.')}} className="block min-h-12 w-full rounded-xl border p-3 text-left text-sm">{d.label} · {new Date(d.updated_at).toLocaleString()}</button>)}</div>:null}
      </div>
      <div className="mt-4 rounded-xl border border-slate-200 p-3">
        <h3 className="mb-1 text-base font-bold">5. Find existing buyer (formal quote preparation)</h3>
        <p className="mb-3 text-xs text-slate-600">Search existing buyer leads in this workspace. Conversion creates an internal draft; every line must pass pricing review before sharing.</p>
        <label className="block text-sm">Company, email or phone<input className={field} value={customerTerm} onChange={e=>{setCustomerTerm(e.target.value);setSelectedLeadId('')}} placeholder="At least 3 characters"/></label>
        <button disabled={pending||customerTerm.trim().length<3} onClick={lookupCustomers} className="mt-2 min-h-11 rounded-xl border px-4 text-sm font-semibold disabled:opacity-50">Find Customer</button>
        {customerLookupError?<p role="status" className="mt-2 text-sm text-amber-800">{customerLookupError}</p>:null}
        <div className="mt-2 space-y-2">{customerMatches.map(c=><label key={c.id} className="flex min-h-12 items-center gap-3 rounded-lg border p-3 text-sm"><input type="radio" name="customer" checked={selectedLeadId===c.id} onChange={()=>setSelectedLeadId(c.id)}/><span><strong>{c.company_name}</strong><span className="block text-xs">{c.contact_name??''} · {c.phone??c.email??''}</span></span></label>)}</div>
        {selectedLeadId?<p className="mt-2 text-xs text-emerald-800">Existing lead selected. No changes to this lead have been made.</p>:null}
        {!selectedLeadId?<div className="mt-3 grid gap-2 sm:grid-cols-3"><label className="text-sm">New company<input className={field} value={newCompany} onChange={e=>setNewCompany(e.target.value)}/></label><label className="text-sm">Phone<input className={field} value={newPhone} onChange={e=>setNewPhone(e.target.value)}/></label><label className="text-sm">Email<input className={field} value={newEmail} onChange={e=>setNewEmail(e.target.value)}/></label></div>:null}
        <button disabled={pending||!draftId||JSON.stringify(basket)!==savedBasketFingerprint||basket.some(item=>item.engine==='manual')} onClick={convertDraft} className="mt-3 min-h-12 w-full rounded-xl bg-emerald-700 p-3 font-bold text-white disabled:opacity-50">Create Draft for Pricing Review</button>{convertError?<p role="alert" className="mt-2 text-sm text-red-700">{convertError}</p>:null}
      </div>
      <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">A converted draft remains internal until its product lines are recalculated and approved in the standard quote builder; unpriced lines cannot be sent.</p>
    </section>
  </div>;
}
