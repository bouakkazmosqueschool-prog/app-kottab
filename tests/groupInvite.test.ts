import test from 'node:test';
import assert from 'node:assert/strict';
import {chatUrl,groupInvite,guardianContacts,invitationText} from '../src/lib/groupInvite.ts';
const link='https://chat.whatsapp.com/ABCDEFGHIJKLMNOPQRSTUV?s=cl&p=i&iam=2';
test('only links to WhatsApp groups',()=>{
 assert.equal(groupInvite(link),link);
 assert.equal(groupInvite(link.replace('.com/','.com.evil/')),'');
 assert.equal(chatUrl('212600000000','A','javascript:test'),'');
});
test('individual numbered rows for siblings and preferred WhatsApp',()=>{
 const base={active:true,guardianPhone:'0600000000'};
 const {contacts,unique}=guardianContacts([
 {...base,id:'B',studentNumber:2,fullName:'ثاني',guardianPhone:'0700000000',guardianWhatsApp:'+212600000000'},
 {...base,id:'A',studentNumber:1,fullName:'أول'},
 ]);
 assert.equal(unique,1);
 assert.deepEqual(contacts.map(c=>[c.index,c.id,c.shared]),[[1,'A',true],[2,'B',true]]);
 const url=new URL(chatUrl(contacts[0].phone,contacts[0].name,link));
 assert.equal(url.pathname,'/212600000000');
 assert.equal(url.searchParams.get('text'),invitationText('أول',link));
 assert.ok(!url.searchParams.get('text')?.includes('ثاني'));
});
