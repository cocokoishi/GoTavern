import test from 'node:test';
import assert from 'node:assert/strict';
import {newManual} from './check-snapshot-handoff.mjs';
const bytes=Buffer.from('春'),a={name:'settings_default-user_20261209-081115.json',size:3},b={name:'settings_default-user_20261209-081116.json',size:3};
test('manual file must be new and the prior autosave must still exist',()=>{assert.equal(newManual([a],[b,a],bytes).name,b.name);for(const after of [[a],[b],[a,b,b],[a,{...b,size:1}],[a,{...b,name:'different.json'}]])assert.throws(()=>newManual([a],after,bytes));});
