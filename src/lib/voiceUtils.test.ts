import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectSpeechLocale,
  splitSpeechSentences,
  stripMarkdownForSpeech,
} from './voiceUtils';

test('stripMarkdownForSpeech removes markdown syntax, links, and code blocks cleanly', () => {
  const raw = '## Hello **world**\nCheck [Zelora](https://zelora.ai) and `const x = 1`.\n```ts\nconsole.log(1)\n```';
  const cleaned = stripMarkdownForSpeech(raw);
  assert.equal(cleaned.includes('##'), false);
  assert.equal(cleaned.includes('**'), false);
  assert.equal(cleaned.includes('https://'), false);
  assert.equal(cleaned.includes('Hello world'), true);
  assert.equal(cleaned.includes('Zelora'), true);
  assert.equal(cleaned.includes('Code snippet omitted.'), true);
});

test('detectSpeechLocale detects Bengali script and falls back cleanly for English', () => {
  assert.equal(detectSpeechLocale('আমি ভালো আছি, তুমি কেমন আছো?', 'en-US'), 'bn-BD');
  assert.equal(detectSpeechLocale('Hello, how can I help you today?', 'en-US'), 'en-US');
  assert.equal(detectSpeechLocale('Hello there', 'bn-BD'), 'bn-BD');
});

test('splitSpeechSentences splits English and Bengali sentences into TTS-safe chunks', () => {
  const en = splitSpeechSentences('Hello friend! How are you doing today? Everything is ready.');
  assert.deepEqual(en, ['Hello friend!', 'How are you doing today?', 'Everything is ready.']);

  const bn = splitSpeechSentences('আমি জেলোরা এআই। আজকে তোমাকে কীভাবে সাহায্য করতে পারি?');
  assert.deepEqual(bn, ['আমি জেলোরা এআই।', 'আজকে তোমাকে কীভাবে সাহায্য করতে পারি?']);

  const longText = Array.from({ length: 40 }, () => 'conversation').join(' ');
  const chunks = splitSpeechSentences(longText, 100);
  assert.equal(chunks.length > 1, true);
  assert.equal(chunks.every((c) => c.length <= 100), true);
});
