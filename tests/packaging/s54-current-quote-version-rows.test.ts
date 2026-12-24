import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createScopedIdBatchReader } from '../../src/lib/queries/scoped-id-batches';
import { readCurrentQuoteVersionRows } from '../../src/lib/queries/current-quote-version-rows';

const ids=Array.from({length:1080},(_,i)=>'version-'+String(i).padStart(4,'0'));
const versions=ids.map(id=>({id,quote_id:'quote-'+id,version_no:1,status:'draft'}));
const lines=ids.flatMap((quote_version_id,i)=>Array.from({length:i<4?135:1},(_,n)=>({
  id:'line-'+String(i).padStart(4,'0')+'-'+String(n).padStart(3,'0'),quote_version_id,sort_order: n, product_id:'product-'+n,
})));
type Call={p_organization_id:string;p_version_ids:string[];p_after_line_id:string|null};
function mock(mode?:'missing'|'timeout'|'scope'|'cursor') {
  const calls:Call[]=[];
  let directCalls=0, active=0,max=0;
  const client={
    rpc(name:string,args:Call){
      assert.equal(name,'crm_read_current_quote_version_page_v1');
      calls.push(args);
      max=Math.max(max,++active);
      return Promise.resolve().then(()=>{
        active--;
        if(mode==='missing') return {data:null,error:{code:'PGRST202',message:'not found'}};
        if(mode==='timeout') return {data:null,error:{code:'57014',message:'timeout'}};
        const visible=versions.filter(v=>args.p_version_ids.includes(v.id));
        const rows=lines.filter(l=>args.p_version_ids.includes(l.quote_version_id)&&(!args.p_after_line_id||l.id>args.p_after_line_id));
        if(mode==='scope')return {data:{versions:[],lines:[{id:'foreign',quote_version_id:'foreign'}],next_after_id:null},error:null};
        return {data:{versions:args.p_after_line_id?[]:visible,
          lines:rows.slice(0,500),next_after_id:mode==='cursor'?'bad':rows.length>500?rows[499].id:null},error:null};
      });
    },
    from(table:string) {return {select(columns:string){return {in(key:string,batch:string[]){
      directCalls++;
      assert.ok(batch.length<=64);
      const source=table==='quote_versions'?versions:lines;
      return Promise.resolve({data:source.filter(r=>batch.includes((r as any)[key])),error:null});
    }}}}},
  };
  return {client:client as never,calls,getDirect:()=>directCalls,getMax:()=>max};
}

test('1,080 versions become five bounded batches plus one cursor page; exact projections and all lines preserved',async()=>{
  const m=mock();
  const result=await readCurrentQuoteVersionRows(m.client,'tenant',[...ids.reverse(),ids[0]],createScopedIdBatchReader(64,2));
  assert.equal(result.versions.error,null);
  assert.equal(result.lines.error,null);
  assert.equal(result.versions.data.length,1080);
  assert.equal(result.lines.data.length,lines.length);
  assert.equal(m.calls.length,6);
  assert.equal(m.getDirect(),0);
  assert.equal(m.getMax(),2);
  assert.ok(m.calls.every(c=>c.p_organization_id==='tenant'&&c.p_version_ids.length<=256));
  assert.deepEqual(result.versions.data.map(v=>v.id),ids);
  const expected=[...lines].sort((a,b)=>ids.indexOf(a.quote_version_id)-ids.indexOf(b.quote_version_id)||a.sort_order-b.sort_order).map(({sort_order,...l})=>l);
  assert.deepEqual(result.lines.data,expected);
  ids.reverse();
});

test('empty cohort does not call DB; missing RPC fallback calls former exact bounded reads once',async()=>{
  const m=mock('missing');
  assert.deepEqual(await readCurrentQuoteVersionRows(m.client,'tenant',[],createScopedIdBatchReader()),{versions:{data:[],error:null},lines:{data:[],error:null}});
  assert.equal(m.calls.length,0);
  const result=await readCurrentQuoteVersionRows(m.client,'tenant',ids.slice(0,130),createScopedIdBatchReader());
  assert.equal(m.calls.length,1);
  assert.equal(m.getDirect(),6);
  assert.equal(result.versions.data.length,130);
});

test('timeouts, unexpected scope and nonadvancing cursors remain errors; no expensive fallback',async()=>{
  for (const mode of ['timeout','scope','cursor'] as const) {
    const m=mock(mode);
    const result=await readCurrentQuoteVersionRows(m.client,'tenant',ids.slice(0,12),createScopedIdBatchReader());
    assert.ok(result.lines.error);
    assert.equal(m.calls.length,1);
    assert.equal(m.getDirect(),0);
    assert.equal(result.lines.data.length,0);
  }
});
