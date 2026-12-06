"""Splits the King James Version into one JSON file per book under public/bible/kjv/.

The KJV text is in the public domain. Source file: en_kjv.json from
https://github.com/thiagobodruk/bible (MIT for the file structure).
Usage: python3 scripts/build-bible.py path/to/en_kjv.json
"""
import json, os, sys

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'bible', 'kjv')
os.makedirs(OUT, exist_ok=True)
books = json.load(open(sys.argv[1], encoding='utf-8-sig'))
index = []
for i, b in enumerate(books, 1):
    chapters = [[v.strip() for v in ch] for ch in b['chapters']]
    with open(os.path.join(OUT, f'{i}.json'), 'w', encoding='utf-8') as f:
        json.dump(chapters, f, ensure_ascii=False, separators=(',', ':'))
    index.append({'id': i, 'name': b['name'], 'abbrev': b['abbrev'], 'chapters': len(chapters), 'testament': 'OT' if i <= 39 else 'NT'})
with open(os.path.join(OUT, 'books.json'), 'w', encoding='utf-8') as f:
    json.dump(index, f, ensure_ascii=False, separators=(',', ':'))
print(len(index), 'books')
