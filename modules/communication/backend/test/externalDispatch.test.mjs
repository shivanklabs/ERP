import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dispatchHighPriorityNotice } from '../src/externalDispatch.ts';

function samplePayload(overrides = {}) {
  return {
    broadcastId: 'bc-1',
    broadcastCode: 'NTC-2026-100001',
    title: 'BCA Sem 1 Datesheet Released',
    body: 'Final exam starts on 10 May 2027.',
    category: 'DATESHEET',
    priority: 'HIGH',
    departmentCode: 'BCA',
    targetAudience: 'STUDENTS',
    ...overrides,
  };
}

test('NORMAL general notice does not trigger external WhatsApp/SMS dispatch', async () => {
  const result = await dispatchHighPriorityNotice(
    samplePayload({ category: 'GENERAL_NOTICE', priority: 'NORMAL' }),
  );
  assert.equal(result.status, 'NOT_REQUIRED');
  assert.equal(result.channels.whatsapp, 'disabled');
  assert.equal(result.channels.sms, 'disabled');
});

test('HIGH priority datesheet queues cleanly when provider env vars are unset', async () => {
  const prevWa = process.env.COMM_WHATSAPP_WEBHOOK_URL;
  const prevSms = process.env.COMM_SMS_WEBHOOK_URL;
  delete process.env.COMM_WHATSAPP_WEBHOOK_URL;
  delete process.env.COMM_SMS_WEBHOOK_URL;
  try {
    const result = await dispatchHighPriorityNotice(samplePayload());
    assert.equal(result.status, 'QUEUED_PROVIDER');
    assert.equal(result.channels.whatsapp, 'disabled');
    assert.equal(result.channels.sms, 'disabled');
  } finally {
    if (prevWa !== undefined) process.env.COMM_WHATSAPP_WEBHOOK_URL = prevWa;
    if (prevSms !== undefined) process.env.COMM_SMS_WEBHOOK_URL = prevSms;
  }
});

test('URGENT low attendance dispatches to configured WhatsApp & SMS webhooks and returns SENT', async () => {
  const prevWa = process.env.COMM_WHATSAPP_WEBHOOK_URL;
  const prevSms = process.env.COMM_SMS_WEBHOOK_URL;
  const prevDomain = process.env.COMM_EMAIL_DOMAIN;
  process.env.COMM_WHATSAPP_WEBHOOK_URL = 'https://example.invalid/whatsapp';
  process.env.COMM_SMS_WEBHOOK_URL = 'https://example.invalid/sms';
  process.env.COMM_EMAIL_DOMAIN = 'dpgdc.edu.in';
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
    return { ok: true };
  };
  try {
    const result = await dispatchHighPriorityNotice(
      samplePayload({ category: 'LOW_ATTENDANCE', priority: 'URGENT' }),
      fakeFetch,
    );
    assert.equal(result.status, 'SENT');
    assert.equal(result.channels.whatsapp, 'sent');
    assert.equal(result.channels.sms, 'sent');
    assert.equal(result.senderDomain, 'dpgdc.edu.in');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body.channel, 'WHATSAPP');
    assert.equal(calls[1].body.channel, 'SMS');
  } finally {
    if (prevWa === undefined) delete process.env.COMM_WHATSAPP_WEBHOOK_URL;
    else process.env.COMM_WHATSAPP_WEBHOOK_URL = prevWa;
    if (prevSms === undefined) delete process.env.COMM_SMS_WEBHOOK_URL;
    else process.env.COMM_SMS_WEBHOOK_URL = prevSms;
    if (prevDomain === undefined) delete process.env.COMM_EMAIL_DOMAIN;
    else process.env.COMM_EMAIL_DOMAIN = prevDomain;
  }
});

test('failed webhook falls back safely to QUEUED_PROVIDER without throwing', async () => {
  const prevWa = process.env.COMM_WHATSAPP_WEBHOOK_URL;
  process.env.COMM_WHATSAPP_WEBHOOK_URL = 'https://example.invalid/whatsapp';
  const failingFetch = async () => {
    throw new Error('network timeout');
  };
  try {
    const result = await dispatchHighPriorityNotice(samplePayload(), failingFetch);
    assert.equal(result.status, 'QUEUED_PROVIDER');
    assert.equal(result.channels.whatsapp, 'failed');
  } finally {
    if (prevWa === undefined) delete process.env.COMM_WHATSAPP_WEBHOOK_URL;
    else process.env.COMM_WHATSAPP_WEBHOOK_URL = prevWa;
  }
});
