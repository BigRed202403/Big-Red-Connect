import test from 'node:test';import assert from 'node:assert/strict';import {manualExcursionDraft} from './permanent-manual-excursion.mjs';
test('owner form reuses common ride fields with distinct event, venue, duration and ordered stops',()=>{
 const time='2026-12-24T20:00:00Z';
 assert.deepEqual(manualExcursionDraft({phone:'+1 (405) 555-0123',pickup:' pickup ',dropoff:' final ',stops:[' one ','',' two '],time,passengers:'4',eventName:' Lights ',eventAddress:' Park ',duration:'120',venueId:'custom'}),{phone:'4055550123',pickup:'pickup',dropoff:'final',stops:['one','two'],pickupMs:Date.parse(time),passengers:4,eventName:'Lights',eventAddress:'Park',durationMinutes:120,venueId:'custom'});
});
