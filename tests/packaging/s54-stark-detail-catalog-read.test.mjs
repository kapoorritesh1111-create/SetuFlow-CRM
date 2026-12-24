import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the actual production loader body with instrumented query builders.
// This tests its orchestration rather than asserting only the option's spelling.
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const src = read('src/lib/queries/query-core.ts');
const body = src.slice(src.indexOf('export async function getLeadProfileData('), src.indexOf('export async function getComplianceWorkspaceData(')).replace('export async', 'async');
const baseRows = { leads:{id:'lead',notes:'note',owner_user_id:'owner'}, products:[{id:'product',name:'P'}], markets:[{id:'market',name:'M'}], lead_markets:[{market_id:'market'}], lead_product_interests:[{product_id:'product'}], lead_follow_ups:[{id:'f'}], lead_activities:[{id:'a'}], communications:[{id:'c'}], quotes:[{id:'q',lead_id:'lead',current_version_id:'v',currency:'INR'}], quote_line_items:[{id:'line',quote_id:'q',product_id:'product'}], quote_version_line_items:[{id:'version-line',quote_version_id:'v',product_id:'product'}], quote_versions:[{id:'v',quote_id:'q',pdf_document_id:'doc'}], documents:[{id:'doc',related_id:'q'}], product_variants:[{id:'variant',product_id:'product'}], product_pricing_rules:[{id:'rule',product_id:'product'}] };
function fixture() {
 const trace=[];
 const client={};
 // Keep each chain independent and thenable.
 client.from=(table)=>{const chain=new Proxy({}, {get(_,key){if(key==='then')return (resolve,reject)=>{trace.push(table);return Promise.resolve({data:baseRows[table]??[],error:null}).then(resolve,reject);};return ()=>chain;}});return chain;};
 const context={hasSupabaseEnv:true,createClient:async()=>client,rows:x=>x??[],addIssue:()=>{},getOrganizationStages:async()=>({stages:[{id:'stage'}],pipelines:[]}),getOrganizationMemberUserIds:async()=>['member'],getOrganizationProfiles:async()=>[{id:'member'}],resolveBoundedQueryReads:async(reads)=>Promise.all(reads),PRODUCT_VARIANTS_QUERY_LIMIT:100,getActivePricingRuleSetIds:async()=>{trace.push('pricing_rule_sets');return ['set'];},getScopedPricingTables:async(_org,_ids,variants,prices,rules)=>{trace.push('scoped-pricing-helper');return {variants,prices,rules};},synthesizeCatalogPricesFromRules:()=>[],mergeSyntheticPrices:(prices)=>prices,buildQuoteVariantKey:r=>r.id,buildSyntheticQuoteLineItemsFromVersionLines:(_map,lines)=>lines.map(l=>({...l,quote_id:'q'})),groupRowsByKey:(items,fn)=>items.reduce((m,i)=>m.set(fn(i),[...(m.get(fn(i))??[]),i]),new Map()),parseLeadWorkflow:notes=>({plainNotes:notes,workflow:{}})};
 const compiled=ts.transpileModule(body,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 vm.createContext(context);vm.runInContext(compiled+'\nthis.load=getLeadProfileData;',context);
 return { trace, load:context.load };
}
test('Stark display omits catalog-only reads but preserves detail, quote/version lines, communication and readiness fields',async()=>{
 const full=fixture(), slim=fixture();const [f,s]=await Promise.all([full.load('org','lead'),slim.load('org','lead',{includeCatalogPricing:false})]);
 for(const key of Object.keys(f).filter(k=>!['variants','prices','pricingRules'].includes(k)))assert.deepEqual(JSON.parse(JSON.stringify(s[key])),JSON.parse(JSON.stringify(f[key])),key);
 for(const key of ['product_variants','product_pricing_rules','pricing_rule_sets','scoped-pricing-helper']){assert.ok(full.trace.includes(key),key);assert.ok(!slim.trace.includes(key),key);}
 assert.equal(full.trace.length-slim.trace.length,4);
 assert.equal(s.quotes[0].lineItems.length,2);assert.equal(s.communications.length,1);assert.equal(s.activities.length,1);assert.equal(s.linkedProducts.length,1);
});
