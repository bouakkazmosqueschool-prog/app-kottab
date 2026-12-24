import test from 'node:test';
import assert from 'node:assert/strict';
import {chatUrl,groupInvite,guardianContacts,invitationText} from '../src/lib/groupInvite.ts';
const link='https://chat.whatsapp.com/ABCDEFGHIJKLMNOPQRSTUV?s=cl&p=i&iam=2';
test('only links to WhatsApp groups',()=>{
 assert.equal(groupInvite(link),link);
 assert.equal(groupInvite(link.replace('.com/','.com.evil/')),'');
 assert.equal(chatUrl('212600000000',['A'],'javascript:test'),'');
});
test('one numbered invitation per WhatsApp number with all sibling names',()=>{
 const base={active:true,guardianPhone:'0600000000'};
 const {contacts,total}=guardianContacts([
 {...base,id:'B',studentNumber:2,fullName:'ثاني',guardianPhone:'0700000000',guardianWhatsApp:'+212600000000'},
 {...base,id:'A',studentNumber:1,fullName:'أول'},
 ]);
 assert.equal(total,2);
 assert.deepEqual(contacts.map(c=>[c.index,c.names]),[[1,['أول','ثاني']]]);
 const url=new URL(chatUrl(contacts[0].phone,contacts[0].names,link));
 assert.equal(url.pathname,'/212600000000');
 assert.equal(url.searchParams.get('text'),invitationText(['أول','ثاني'],link));
 assert.ok(url.searchParams.get('text')?.includes('ثاني'));
});
