import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';

const fixtureUrl='https://meet.setuflowcrm.com/join/00000000-0000-4000-8000-000000000001#invite='+'A'.repeat(43);
const responseBase='https://mail.setuflowcrm.com/rsvp/00000000-0000-4000-8000-000000000002';
const source=readFileSync('src/lib/calendar/invite-delivery.ts','utf8');
const bundle=await build({stdin:{contents:source+'\nexport {nativeGuestInvitationHtml};',resolveDir:process.cwd()+'/src/lib/calendar',sourcefile:'invite-delivery.ts',loader:'ts'},bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'no-provider',setup(b){b.onResolve({filter:/^@\/lib\/supabase\/admin$/},()=>({path:'stub',namespace:'fixtures'}));b.onLoad({filter:/.*/,namespace:'fixtures'},()=>({contents:'export const createAdminSupabaseClient=()=>{throw Error("fixture must not use provider")};'}));}}]});
const {nativeGuestInvitationHtml}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
test('responsive native invitation: one visible Join button, wrapped title and compact accessible RSVP in light/dark',async()=>{
 const html=nativeGuestInvitationHtml({title:'Synthetic meeting with a long title <safe>',location:'Remote',timezone:'Asia/Tbilisi',starts_at:'2030-08-15T10:00Z',ends_at:'2030-08-15T10:30Z',meeting_url:fixtureUrl},'Test Organizer',responseBase,false);
 assert.match(html,/14:00|2:00 PM/); assert.match(html,/14:30|2:30 PM/); assert.match(html,/Asia\/Tbilisi/);
 const browser=await chromium.launch({headless:true,executablePath:process.env.SETU_TEST_CHROMIUM||(existsSync(chromium.executablePath())?chromium.executablePath():'/tmp/chromium'),args:['--no-sandbox']});
 try {
 for(const width of [320,390,430,1024])for(const colorScheme of ['light','dark']){
  const page=await browser.newPage({viewport:{width,height:800},colorScheme});
  await page.route('**/*',r=>r.abort()); // no outbound URL navigation, assets, provider or live links
  await page.setContent(html);
  assert.equal(await page.getByRole('link',{name:'Join meeting',exact:true}).count(),1);
  assert.equal(await page.getByRole('link',{name:'Join meeting'}).getAttribute('href'),fixtureUrl);
  for(const name of ['Accept','Tentative','Decline']){
    const button=page.getByRole('link',{name,exact:true});
    assert.ok((await button.boundingBox()).height>=44);
    assert.ok((await button.getAttribute('href')).startsWith(responseBase+'?response='));
  }
  assert.ok((await page.getByRole('link',{name:'Join meeting'}).boundingBox()).height>=44);
  const bounds=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,viewport:innerWidth,text:document.body.innerText}));
  assert.ok(bounds.scroll<=bounds.viewport,JSON.stringify(bounds));
  assert.ok(!bounds.text.includes('https://'));assert.ok(!bounds.text.includes('#invite='));
  assert.match(bounds.text,/Test Organizer/);assert.match(bounds.text,/Synthetic meeting with a long title <safe>/);
  if(width===390&&process.env.S54_INVITE_SCREENSHOTS) await page.screenshot({path:process.env.S54_INVITE_SCREENSHOTS+'/invite-'+colorScheme+'.png',fullPage:true});
  await page.close();
 }
 } finally{await browser.close()}
});
