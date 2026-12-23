// Narrow source transformation; refuses drift. Tested against the actual Dec 22
// deployed module without storing production source in GitHub.
function once(s,a,b){if(s.split(a).length!==2)throw Error('Signed ingress anchor mismatch');return s.replace(a,()=>b)}
export function patchSignedIngress(source){
 source=once(source,"acceptVerifiedMessage,now=Date.now}={})","acceptVerifiedMessage,acceptOrdinaryRideMessage,now=Date.now}={})");
 source=once(source,"  // Ignore normal messages, outgoing events, unrelated inboxes and group/media.","  // Ignore outgoing events, unrelated inboxes and group/media. Verification is handled first.");
 source=once(source,"||!/^BRC VERIFY [a-f0-9]{32}$/.test(r.text))return reply(204);",")return reply(204);");
 const verify="  try{await acceptVerifiedMessage({phone:c.senderIdentifier,message:r.text,eventAt});return reply(204)}catch{return reply(503)}";
 source=once(source,verify,`  if(/^BRC VERIFY [a-f0-9]{32}$/.test(r.text)){
${verify}
  }
  // Malformed/alternate verification attempts must not be forwarded either.
  if(/\\b(?:verify|verification|code)\\b/i.test(r.text)||typeof acceptOrdinaryRideMessage!=='function')return reply(204);
  // This callback is optional, private, and MUST fail closed. A fallback failure
  // never changes Rider Hub verification handling or causes webhook delivery retries.
  try{await acceptOrdinaryRideMessage({id:r.id,phone:c.senderIdentifier,text:r.text,eventAt})}catch{}
  return reply(204);`);
 return source;
}
