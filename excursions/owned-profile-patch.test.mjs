import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOwnedProfilePatch as validate} from './owned-profile-patch.mjs';
test('editable profile fields preserved and trimmed',()=>assert.deepEqual(validate({name:' Test ',homeAddress:' Example ',gateCode:' 123 ',notes:' note ',notifyPref:'both'}),{name:'Test',homeAddress:'Example',gateCode:'123',notes:'note',notifyPref:'both'}));
test('all existing notification choices accepted',()=>{for(const notifyPref of ['both','sms','push'])assert.deepEqual(validate({notifyPref}),{notifyPref})});
test('identity and unknown fields rejected',()=>{for(const key of ['riderId','phone','role','__proto__','constructor'])assert.throws(()=>validate(JSON.parse(JSON.stringify({[key]:'test'}))))});
test('invalid input and values rejected',()=>{for(const input of [null,[],{},'name',{name:42},{notifyPref:'all'},{notes:'a\u0000b'}])assert.throws(()=>validate(input))});
test('field bounds enforced and optional fields can be cleared',()=>{for(const [key,max] of Object.entries({name:120,homeAddress:500,gateCode:200,notes:2000})){assert.throws(()=>validate({[key]:'a'.repeat(max+1)}));assert.equal(validate({[key]:'a'.repeat(max)})[key].length,max);assert.equal(validate({[key]:''})[key],'')}});
