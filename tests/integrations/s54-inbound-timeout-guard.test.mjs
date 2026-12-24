import assert from 'node:assert/strict';
import inbound from '../../src/features/integrations/interakt/inbound-action-page.ts';
const {readInboundPageWithRolloutFallback, InboundWorkspaceUnavailableError, InboundActionQueueUnavailableError} = inbound;
let calls=[];
let failure=null, fallbackFailure=null;
const read=async rpc=>{calls.push(rpc); if(rpc.endsWith('action_page')&&failure) throw failure; if(rpc==='stark_inbound_workspace_page'&&fallbackFailure) throw fallbackFailure; return {rpc}};
const action='stark_inbound_workspace_action_page', legacy='stark_inbound_workspace_page';
const error=(code,message)=>Object.assign(new Error(message),{code});
assert.deepEqual(await readInboundPageWithRolloutFallback(read,false),{rpc:action}); assert.deepEqual(calls,[action]);
for(const code of ['57014','08006','PGRST003','42501','429','FETCH_ERROR',undefined]){
 calls=[]; failure=error(code,'cancel or unavailable '+action);
 await assert.rejects(readInboundPageWithRolloutFallback(read,false),InboundWorkspaceUnavailableError); assert.deepEqual(calls,[action]);
}
for(const code of ['PGRST202','42883']){
 calls=[]; failure=error(code,'Could not find '+action); assert.deepEqual(await readInboundPageWithRolloutFallback(read,false),{rpc:legacy}); assert.deepEqual(calls,[action,legacy]);
 calls=[]; await assert.rejects(readInboundPageWithRolloutFallback(read,true),InboundActionQueueUnavailableError); assert.deepEqual(calls,[action]);
 calls=[]; failure=error(code,'missing unrelated function'); await assert.rejects(readInboundPageWithRolloutFallback(read,false),InboundWorkspaceUnavailableError); assert.deepEqual(calls,[action]);
}
calls=[]; failure=error('PGRST202','missing '+action); fallbackFailure=error('57014','timeout'); await assert.rejects(readInboundPageWithRolloutFallback(read,false),InboundWorkspaceUnavailableError); assert.deepEqual(calls,[action,legacy]);
console.log('PASS: 15 cases (including timeout, connection, permission, missing action RPC, exact queue, unrelated missing function, and legacy timeout); exact attempted RPC sequence asserted.');
