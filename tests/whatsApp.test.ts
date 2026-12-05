import assert from 'node:assert/strict';
import test from 'node:test';
import { displayWhatsAppNumber, localWhatsAppNumber, parentWhatsAppLink, whatsAppNumber } from '../src/lib/whatsApp.ts';

test('formats Moroccan and international WhatsApp destinations', () => {
  for (const input of ['06 00 00 00 00', '+212 600-000-000', '00212600000000', '٠٦٠٠٠٠٠٠٠٠']) {
    assert.equal(whatsAppNumber(input), '212600000000');
  }
  assert.equal(whatsAppNumber('+33 6 00 00 00 00'), '33600000000');
  assert.equal(whatsAppNumber('06 abc 000000'), undefined);
  assert.equal(whatsAppNumber('0612'), undefined);
});

test('shows a WhatsApp number only when it adds a distinct contact', () => {
  assert.equal(displayWhatsAppNumber('06 00 00 00 00', null), undefined);
  assert.equal(displayWhatsAppNumber('06 00 00 00 00', '  '), undefined);
  assert.equal(displayWhatsAppNumber('06 00 00 00 00', '06 00 00 00 00'), undefined);
  assert.equal(displayWhatsAppNumber('٠٦٠٠٠٠٠٠٠٠', '+212 600-000-000'), undefined);
  assert.equal(displayWhatsAppNumber('00212600000000', '212600000000'), undefined);
  assert.equal(displayWhatsAppNumber('+33 6 00 00 00 00', '0033600000000'), undefined);
  assert.equal(displayWhatsAppNumber('06 00 00 00 00', '+212700000000'), '0700000000');
  assert.equal(displayWhatsAppNumber(null, '+212700000000'), '0700000000');
  assert.equal(displayWhatsAppNumber(null, '00212 600-000-000'), '0600000000');
  assert.equal(displayWhatsAppNumber(null, '+33 6 00 00 00 00'), '+33 6 00 00 00 00');
});

test('opens the intended recipient with the parent link in an Arabic draft', () => {
  const publicUrl = 'https://example.test/public-student/example';
  const href = parentWhatsAppLink('0700000000', publicUrl);
  assert.ok(href);
  const url = new URL(href);
  assert.equal(url.origin, 'https://wa.me');
  assert.equal(url.pathname, '/212700000000');
  assert.equal(parentWhatsAppLink('+212700000000', publicUrl), href);
  assert.equal(url.searchParams.get('text'), `السلام عليكم، يمكنكم متابعة تقدّم التلميذ عبر هذا الرابط: ${publicUrl}`);
  assert.equal(parentWhatsAppLink(undefined, publicUrl), undefined);
  assert.equal(parentWhatsAppLink('0700000000', ''), undefined);
});

test('shows editable Moroccan numbers in local format and round-trips the same destination', () => {
  for (const [saved, editable] of [['+212600000000', '0600000000'], ['+212700000000', '0700000000']]) {
    assert.equal(localWhatsAppNumber(saved), editable);
    assert.equal(whatsAppNumber(editable), whatsAppNumber(saved));
  }
  assert.equal(localWhatsAppNumber('+33600000000'), '+33600000000');
  assert.equal(localWhatsAppNumber(''), '');
});

test('places the student name before the published notice and tracking link', () => {
  const tracking = 'https://example.test/public-student/new-token';
  const notice = { studentName: '  يحيى  المثال ', message: 'يرجى التواصل معنا.\nالسؤال: هل الموعد مناسب؟ & #' };
  const href = parentWhatsAppLink('07 00 00 00 00', tracking, notice);
  assert.ok(href);
  const url = new URL(href);
  assert.equal(url.pathname, '/212700000000');
  assert.equal(url.searchParams.get('text'),
    `السلام عليكم،\n\nالطالب: يحيى المثال\n\nرسالة من الكُتّاب:\n${notice.message}\n\nيمكنكم متابعة تقدّم التلميذ عبر هذا الرابط: ${tracking}`);
  assert.equal(parentWhatsAppLink(undefined, tracking, notice), undefined);
  assert.equal(parentWhatsAppLink('0700000000', '', notice), undefined);
});
