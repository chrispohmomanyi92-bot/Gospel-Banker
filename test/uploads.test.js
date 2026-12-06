import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.MEDIA_DIR = (await import('node:os')).tmpdir() + '/gb-test-media';
const { classifyUpload } = await import('../server/videos.js');

test('uploads are sorted into video, audio and file', () => {
  assert.deepEqual(classifyUpload('video/mp4', 'sermon.mp4'), { kind: 'video', ext: '.mp4' });
  assert.deepEqual(classifyUpload('audio/mpeg', 'wimbo.mp3'), { kind: 'audio', ext: '.mp3' });
  assert.deepEqual(classifyUpload('application/pdf', 'lesson.pdf'), { kind: 'file', ext: '.pdf' });
});
test('a missing or generic type falls back to the file extension', () => {
  assert.equal(classifyUpload('application/octet-stream', 'Choir.M4A').kind, 'audio');
  assert.equal(classifyUpload('', 'study.docx').kind, 'file');
});
test('programs and web pages are refused', () => {
  for (const [type, name] of [['application/x-msdownload', 'setup.exe'], ['text/html', 'page.html'], ['image/svg+xml', 'logo.svg'], ['application/octet-stream', 'run.sh']]) {
    assert.equal(classifyUpload(type, name), null, name);
  }
});

test('videos phones can play are only rearranged; others are converted', async () => {
  const { plan } = await import('../server/media-processing.js');
  const v = (codec_name, extra = {}) => ({ codec_type: 'video', codec_name, pix_fmt: 'yuv420p', profile: 'High', ...extra });
  assert.equal(plan({ streams: [v('h264'), { codec_type: 'audio', codec_name: 'aac' }] }), 'remux');
  assert.equal(plan({ streams: [v('h264')] }), 'remux');
  assert.equal(plan({ streams: [v('hevc'), { codec_type: 'audio', codec_name: 'aac' }] }), 'convert');
  assert.equal(plan({ streams: [v('h264', { pix_fmt: 'yuv420p10le', profile: 'High 10' })] }), 'convert');
  assert.equal(plan({ streams: [v('h264'), { codec_type: 'audio', codec_name: 'pcm_s16le' }] }), 'convert');
  assert.equal(plan({ streams: [{ codec_type: 'audio', codec_name: 'mp3' }] }), 'skip');
});
