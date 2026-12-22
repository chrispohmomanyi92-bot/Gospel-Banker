import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.MEDIA_DIR = (await import('node:os')).tmpdir() + '/gb-test-media';
const { youtubeId } = await import('../server/videos.js');

test('YouTube video ids are read from the usual kinds of link', () => {
  const id = 'dQw4w9WgXcQ';
  for (const link of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtube.com/watch?v=${id}&t=42s&list=PL123`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://music.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}`,
    `https://youtu.be/${id}?si=abcDEF`,
    `youtu.be/${id}`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/live/${id}?feature=share`,
    `https://www.youtube.com/embed/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}`,
    `  ${id}  `,
  ]) assert.equal(youtubeId(link), id, link);
});

test('anything else is refused', () => {
  for (const bad of ['', 'hello', 'https://vimeo.com/123456789', 'https://youtube.com/@ItIsWritten', 'https://www.youtube.com/watch?v=short',
    'https://evil.example/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://youtu.be/<script>xx']) {
    assert.equal(youtubeId(bad), null, bad);
  }
});
