"""Builds public/hymnal/en.json and public/hymnal/scores/*.abc.

Run once by hand; the output is committed. Sources:
  - Hymn numbers, titles and sections of the Seventh-day Adventist Hymnal (1985):
    the sda-hymnal npm package (MIT), data/hymns.db.
  - Sheet music: the Open Hymnal Project (public domain ABC scores),
    https://github.com/mzealey/openhymnal (Complete/ folder).

The 1985 hymnal itself is copyrighted (Review and Herald). Numbers and titles are
facts, so the whole index is included, but lyrics are only included for hymns
whose words are in the public domain (written and published before 1929 by
authors long deceased). Everything else shows the number and title only.

Usage: python3 scripts/build-hymnal.py path/to/hymns.db path/to/openhymnal
"""
import json, os, re, sqlite3, sys

DB, OH = sys.argv[1], sys.argv[2]
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'hymnal')

# Hymns whose words are public domain (classic texts; 19th-century and earlier, or pre-1929).
PD_TEXT = {1, 2, 4, 8, 11, 12, 21, 43, 45, 48, 50, 51, 52, 53, 55, 60, 64, 65, 71, 73, 74, 76, 83, 85, 88, 92, 99,
  103, 104, 107, 108, 109, 114, 115, 116, 117, 118, 119, 122, 123, 124, 125, 126, 130, 131, 132, 135, 137, 139, 140,
  141, 142, 143, 145, 146, 148, 149, 152, 154, 156, 157, 158, 159, 162, 163, 164, 166, 167, 172, 176, 179, 184, 185,
  186, 190, 191, 195, 196, 197, 198, 199, 204, 206, 207, 211, 215, 216, 221, 223, 226, 227, 229, 230, 233, 237, 238,
  240, 241, 244, 245, 248, 249, 250, 254, 256, 257, 265, 271, 279, 280, 282, 283, 285, 286, 287, 294, 296, 298, 300,
  301, 303, 304, 306, 309, 312, 313, 318, 321, 325, 328, 330, 331, 334, 336, 340, 341, 343, 347, 348, 350, 359, 362,
  365, 366, 367, 369, 375, 382, 384, 408, 417, 420, 421, 422, 423, 427, 428, 429, 432, 433, 435, 445, 457, 458, 461,
  462, 463, 465, 466, 468, 469, 470, 473, 474, 477, 478, 483, 485, 487, 489, 495, 499, 500, 501, 504, 506, 507, 508,
  509, 511, 514, 516, 517, 518, 520, 522, 524, 525, 528, 529, 530, 537, 538, 545, 547, 551, 557, 559, 561, 565, 567,
  569, 573, 574, 590, 608, 609, 612, 613, 618, 619, 620, 625, 633, 652, 662, 670, 694}

# SDA hymn number -> Open Hymnal score file (public domain settings; the tune may
# differ from the one printed in the SDA Hymnal, so the tune name is shown).
SCORES = {1: 'Praise_To_The_Lord_The_Almighty-Lobe_Den_Herren', 2: 'All_Creatures_Of_Our_God_And_King-Lasst_Uns_Erfreuen',
  4: 'Praise_My_Soul_The_King_Of_Heaven-Praise_My_Soul-Lauda_Anima', 8: 'We_Gather_Together-Kremser',
  11: 'The_God_Of_Abraham_Praise-Yigdal-Leoni', 12: 'Joyful_Joyful_We_Adore_Thee-Ode_To_Joy',
  21: 'Immortal_Invisible_God_Only_Wise-St_Denio', 45: 'Open_Now_Thy_Gates_Of_Beauty-Unser_Herrscher-Neander',
  50: 'Abide_With_Me-Eventide', 53: 'All_Praise_To_Thee_My_God_This_Night-Tallis_Canon',
  55: 'Jesus_Tender_Shepard_Hear_Me-Evening_Prayer', 60: 'Blessed_Jesus_At_Thy_Word-Liebster_Jesu_wir_Sind_Hier',
  64: 'Lord_Dismiss_Us_With_Thy_Blessing-Regent_Square', 73: 'Holy_Holy_Holy-Nicaea',
  88: 'I_Sing_The_Mighty_Power_Of_God-Ellacombe', 99: 'God_Will_Take_Care_Of_You-Martin', 108: 'Amazing_Grace-New_Britain',
  116: 'Of_The_Fathers_Love_Begotten-Divinum_Mysterium-Corde_Natus', 117: 'The_Advent_of_Our_God-St_Thomas',
  118: 'The_First_Noel-The_First_Noel', 119: 'Angels_From_The_Realms_Of_Glory-Regent_Square',
  122: 'Hark_The_Herald_Angels_Sing-Mendelssohn', 123: 'As_With_Gladness_Men_Of_Old-Dix', 124: 'Away_In_A_Manger-Mueller',
  125: 'Joy_To_The_World-Antioch', 126: 'In_The_Bleak_MidWinter-Cranham',
  131: 'Lo_How_A_Rose_Eer_Blooming-Es_Ist_Ein_Ros_Entsprungen', 132: 'O_Come_All_Ye_Faithful-Adeste_Fideles-Portugese_Hymn',
  135: 'O_Little_Town_Of_Bethlehem-St_Louis', 141: 'What_Child_Is_This-Greensleeves', 142: 'Angels_We_Have_Heard_On_High-Gloria',
  143: 'Silent_Night-Stille_Nacht', 145: 'Songs_Of_Thankfulness_And_Praise-St_Georges_Windsor',
  148: 'O_Love_How_Deep-Deo_Gracias-Agincourt', 154: 'When_I_Survey_The_Wondrous_Cross-Hamburg',
  156: 'O_Sacred_Head_Now_Wounded-Passion_Chorale-Herzlich_Tut_Mich_Verlangen', 157: 'Go_to_Dark_Gethsemane-Gethsemane-Petra',
  158: 'Were_You_There-Were_You_There', 159: 'The_Old_Rugged_Cross-Old_Rugged_Cross', 166: 'Christ_The_Lord_Is_Risen_Today-Llanfair',
  167: 'Alleluia_Sing_To_Jesus-Hyfrydol', 172: 'The_Strife_Is_Oer_The_Battle_Done-Victory-Palestrina',
  185: 'Jesus_Is_All_The_World_to_Me-Jesus_Is_All_The_World_to_Me', 190: 'Jesus_Loves_Me-untitled', 198: 'And_Can_It_Be-Fillmore',
  204: 'Come_Thou_Long_Expected_Jesus-Jefferson', 211: 'Lo_He_Comes_On_Clouds_Descending-Helmsley',
  215: 'The_King_Shall_Come-Consolation-Morning_Song', 216: 'When_the_Roll_is_Called_Up_Yonder-When_the_Roll_is_Called_Up_Yonder',
  223: 'Crown_Him_With_Many_Crowns-Diademata', 226: 'Lift_Up_Your_Heads_Ye_Mighty_Gates-Milwaukee-Macht_Hoch_die_Tuer_Lemke',
  227: 'Jesus_Shall_Reign-Duke_Street', 229: 'All_Hail_The_Power_Of_Jesus_Name-Coronation',
  230: 'All_Glory_Laud_And_Honor-Valet_Will_Ich_Dir_Geben-St_Theodulph', 244: 'My_Song_Shall_Be_Of_Jesus-Sondance',
  250: 'O_For_A_Thousand_Tongues-Azmon', 257: 'Come_Down_O_Love_Divine-Down_Ampney', 265: 'Breathe_On_Me_Breath_Of_God-Aylesbury-Wirksworth',
  300: 'Rock_of_Ages-Toplady', 303: 'Beneath_The_Cross_Of_Jesus-St_Christopher', 304: 'Faith_Of_Our_Fathers-St_Catherine',
  318: 'Whiter_Than_Snow-Whiter_Than_Snow', 330: 'Take_My_Life_And_Let_It_Be-Mozart', 334: 'Come_Thou_Fount-Nettleton',
  341: 'To_God_Be_the_Glory-To_God_Be_the_Glory', 347: 'Built_On_The_Rock-Kirken_Den_Er_Et_Gammelt_Hus',
  350: 'Blest_Be_The_Tie_That_Binds-Dennis', 359: 'Hark_The_Voice_Of_Jesus_Calling-Galilean', 362: 'Lift_High_The_Cross-Crucifier',
  367: 'Rescue_the_Perishing-Rescue_the_Perishing', 382: 'O_Day_Of_Rest_And_Gladness-Woodbird',
  408: 'Lord_Enthroned_In_Heavenly_Splendor-Bryn_Calfaria', 421: 'For_All_The_Saints-Sine_Nomine',
  423: 'Glorious_Things_of_Thee_Are_Spoken-Austria_Haydn-Austrian_Hymn', 429: 'Jerusalem_the_Golden-Ewing',
  445: 'Im_But_A_Stranger_Here-St_Edmund_Sullivan', 458: 'More_Love_To_Thee-More_Love_To_Thee', 461: 'Be_Still_My_Soul-Finlandia',
  462: 'Blessed_Assurance-Blessed_Assurance-Assurance', 468: 'A_Child_of_The_King-Binghamton', 473: 'Nearer_My_God_To_Thee-Bethany',
  477: 'Come_Ye_Disconsolate-Consolator_Webbe', 483: 'I_Need_Thee_Every_Hour-I_Need_Thee_Every_Hour',
  499: 'What_A_Friend_We_Have_In_Jesus-untitled', 504: 'Lord_Jesus_Think_On_Me-Southwell', 506: 'A_Mighty_Fortress_Is_Our_God-Ein_Feste_Burg_Isorhythmic',
  507: 'Moment_By_Moment-Whittle', 509: 'How_Firm_A_Foundation-Foundation-Protection',
  511: 'I_Know_Whom_I_Have_Believed-I_Know_Whom_I_Have_Believed', 514: 'Lord_Of_Our_Life-Iste_Confessor-Rouen',
  517: 'My_Faith_Looks_Up_To_Thee-Olivet', 522: 'My_Hope_Is_Built-Melita', 529: 'Under_His_Wings-Under_His_Wings',
  530: 'It_Is_Well_With_My_Soul-It_Is_Well-Ville_Du_Havre', 537: 'He_Leadeth_Me-He_Leadeth_Me', 538: 'Guide_Me_O_Thou_Great_Jehovah-Cwm_Rhondda',
  545: 'Savior_Like_A_Shepherd_Lead_Us-Bradbury', 547: 'Be_Thou_My_Vision-Slane', 559: 'Now_Thank_We_All_Our_God-Nun_Danket',
  565: 'For_The_Beauty_Of_The_Earth-Dix', 569: 'Pass_Me_Not_O_Gentle_Savior-Pass_Me_Not_O_Gentle_Savior',
  662: 'Let_All_Mortal_Flesh_Keep_Silence-Picardy', 670: 'We_Give_Thee_But_Thine_Own-Energy',
  694: 'Praise_God_From_Whom_All_Blessings_Flow-Old_100th'}

def tune_name(stem):
    parts = stem.split('-')[1:]
    t = parts[0].replace('_', ' ') if parts else ''
    return '' if t in ('untitled',) or not t else t

def clean_abc(text):
    # Keep the tune itself; drop the long project banner comment at the top.
    start = text.find('X:')
    return text[start:].strip() + '\n'

c = sqlite3.connect(DB)
c.row_factory = sqlite3.Row
sections = [dict(id=r['_id'], title=r['Title'], first=r['FirstHymn'], last=r['LastHymn'])
            for r in c.execute('SELECT * FROM Sections WHERE FirstHymn <= 695')]
os.makedirs(os.path.join(OUT, 'scores'), exist_ok=True)
FILES = {f: os.path.join(d, f) for d, _, fs in os.walk(os.path.join(OH, 'Complete')) for f in fs if f.endswith('.abc')}
hymns = []
for r in c.execute('SELECT * FROM Hymns ORDER BY number'):
    n = r['number']
    h = {'n': n, 't': r['title'].strip()}
    if n in PD_TEXT:
        verses = [r[f'verse{i}'] for i in range(1, 8) if r[f'verse{i}']]
        if verses:
            h['v'] = [v.strip() for v in verses]
            if r['refrain']: h['r'] = r['refrain'].strip()
    if n in SCORES:
        stem = SCORES[n]
        src = FILES[stem + '.abc']
        with open(src, encoding='latin-1') as f:
            abc = clean_abc(f.read())
        with open(os.path.join(OUT, 'scores', f'en-{n}.abc'), 'w', encoding='utf-8') as f:
            f.write(abc)
        h['s'] = tune_name(stem) or 'score'
    hymns.append(h)

data = {
    'lang': 'en', 'name': 'Seventh-day Adventist Hymnal (1985)', 'sections': sections, 'hymns': hymns,
    'note': 'Numbers and titles from the 1985 Seventh-day Adventist Hymnal. Words are shown only for hymns in the public domain. Sheet music is from the public-domain Open Hymnal Project; the tune may differ from the one in your hymnal.',
}
with open(os.path.join(OUT, 'en.json'), 'w', encoding='utf-8') as f:
    json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
print(len(hymns), 'hymns,', sum('v' in h for h in hymns), 'with words,', sum('s' in h for h in hymns), 'with scores')
