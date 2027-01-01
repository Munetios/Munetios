# Self-hosted Noto Color Emoji for every Munetios app, in the Munetios-API repository.
#   cd <work folder>; python build-noto-color-emoji.py slices | cut <part> colr|svg | css
# The work folder has dl/ (NotoColorEmoji-Regular.ttf and OFL.txt from github.com/google/fonts ofl/notocoloremoji, emoji-test.txt from
# unicode.org) and api/ (a clone of Munetios-API). Needs fonttools, brotli and lxml. Run slices, then cut for each part in slices.json
# and both formats, then css. beautiful.css must not have the emoji block yet (git checkout beautiful-css first).
import sys
CSS = 'import re,json,os,shutil,hashlib\n\
S=json.load(open(\'slices.json\')); API=\'api\'; D=API+\'/fonts/noto-color-emoji\'; os.makedirs(D,exist_ok=True)\n\
H=lambda p:hashlib.sha256(open(p,\'rb\').read()).hexdigest()[:12]\n\
def rng(cs):\n\
    cs=sorted(cs); out=[]; a=b=cs[0]\n\
    for c in cs[1:]+[None]:\n\
        if c is not None and c==b+1: b=c; continue\n\
        out.append(f\'U+{a:X}\'+(f\'-{b:X}\' if b!=a else \'\')); a=b=c\n\
    return \', \'.join(out)\n\
R={k:rng(v+([0x200D]+list(range(0xE0020,0xE0080)) if k==\'people\' else [])) for k,v in S.items()}\n\
for n in S:\n\
    for x in (\'\',\'-svg\'): shutil.copy(f\'out/noto-color-emoji-{n}{x}.woff2\',D)\n\
shutil.copy(\'dl/OFL.txt\',D)\n\
css=open(API+\'/beautiful-css/beautiful.css\',encoding=\'utf8\',newline=\'\').read(); nl=\'\\r\\n\
\' if \'\\r\\n\
\' in css else \'\\n\
\'; css=css.replace(\'\\r\\n\
\',\'\\n\
\')\n\
mark=\'\\n\
/* Emojis: Noto Color Emoji\'\n\
css=css.split(mark)[0].rstrip(\'\\n\
\')+\'\\n\
\'\n\
faces=[]\n\
for b in re.findall(r\'@font-face\\s*\\{(.*?)\\}\',css,re.S):\n\
    d=dict((k.strip(),v.strip()) for k,v in re.findall(r\'(font-(?:family|style|weight|stretch)):([^;]+)\',b))\n\
    if \'Material\' in d[\'font-family\']: continue\n\
    f=(d[\'font-family\'],d.get(\'font-style\'),d.get(\'font-weight\'),d.get(\'font-stretch\'))\n\
    if f not in faces: faces.append(f)\n\
faces.append((\'"Google Sans Code"\',\'normal\',\'300 800\',None)) # each app brings its own text font for this one\n\
out=[mark+\'\'\', hosted by Munetios. License: fonts/noto-color-emoji/OFL.txt.\n\
   It\'s part of every font above, for emojis only, so every app shows the same ones without naming another font. A browser only\n\
   downloads the parts it shows. The first file is for Chrome, Edge and Firefox, and the second one for Safari. An older browser\n\
   skips both and shows its own emojis. Arrows, check marks and the like stay text.\n\
   Made by scripts/build-noto-color-emoji.py in the Munetios repository. */\n\
\'\'\']\n\
src={n:f\'\'\'src: url("https://api.munetios.com/fonts/noto-color-emoji/noto-color-emoji-{n}.woff2?v={H(D+f"/noto-color-emoji-{n}.woff2")}") format("woff2") tech(color-COLRv1), url("https://api.munetios.com/fonts/noto-color-emoji/noto-color-emoji-{n}-svg.woff2?v={H(D+f"/noto-color-emoji-{n}-svg.woff2")}") format("woff2") tech(color-SVG);\'\'\' for n in S}\n\
fam=[(\'"Noto Color Emoji"\',None,None,None)]+faces\n\
for f in fam:\n\
    for n in S:\n\
        if n==\'keys\' and f is not fam[0]: continue # its digits only belong after a text font\n\
        d=\'\'.join(f\' {k}: {v};\' for k,v in zip((\'font-style\',\'font-weight\',\'font-stretch\'),f[1:]) if v)\n\
        out.append(f\'@font-face {{ font-family: {f[0]};{d} {src[n]} unicode-range: {R[n]}; font-display: swap; }}\\n\
\')\n\
new=css.replace("font-family: \'Munetios UI v4 Font\', \'Google Sans Flex\', \'Google Sans\', Inter, system-ui, sans-serif;","font-family: \'Munetios UI v4 Font\', \'Google Sans Flex\', \'Google Sans\', Inter, \'Noto Color Emoji\', system-ui, sans-serif;")+\'\'.join(out); open(API+\'/beautiful-css/beautiful.css\',\'w\',encoding=\'utf8\',newline=\'\').write(new.replace(\'\\n\
\',nl))\n\
import gzip; print(len(faces),\'faces\',len(css),\'->\',len(new),\'gz\',len(gzip.compress(css.encode())),\'->\',len(gzip.compress(new.encode()))); print({k:len(v) for k,v in R.items()}); print(sorted({f[0] for f in faces}))\n\
'
STEP = sys.argv.pop(1)
if STEP == 'slices':
    import re,json
    from fontTools.ttLib import TTFont
    MOD=set(range(0x1F3FB,0x1F400)); GLUE={0x200D,0xFE0F}|set(range(0xE0020,0xE0080)); KEY=set(b'#*0123456789')|{0x20E3}
    # Characters that interfaces use as plain text: they stay in the text font
    TEXT={0xA9,0xAE,0x203C,0x2049,0x2122,0x2139,0x24C2,0x25AA,0x25AB,0x25B6,0x25C0,0x25FB,0x25FC,0x2611,0x2714,0x2716,0x2934,0x2935,0x2B05,0x2B06,0x2B07,0x3030,0x303D,0x3297,0x3299,0x21A9,0x21AA,*range(0x2194,0x219A)}
    cmap=set(TTFont('dl/NotoColorEmoji-Regular.ttf',lazy=True).getBestCmap())
    groups={};order=[];seqs=[];g=''
    for l in open('dl/emoji-test.txt',encoding='utf8'):
        if l.startswith('# group: '): g=l[9:].strip()
        m=re.match(r'([0-9A-F ]+?)\s*;\s*(fully-qualified|component|minimally-qualified|unqualified)',l)
        if not m: continue
        cs=[int(x,16) for x in m[1].split()]; seqs.append(cs)
        for c in cs: groups.setdefault(c,g)
    parent={}
    def find(x):
        parent.setdefault(x,x)
        while parent[x]!=x: x=parent[x]
        return x
    # Everything joined with U+200D, a skin tone or a tag comes from one file, so only that one has the joiner
    JOIN=[c for cs in seqs if 0x200D in cs or any(x>=0xE0020 for x in cs) for c in cs if c not in GLUE|KEY|TEXT and c in cmap]
    for c in JOIN[1:]: parent[find(c)]=find(JOIN[0])
    # Skin tones and joined emojis must come from one file
    for cs in seqs:
        b=[c for c in cs if c not in GLUE|KEY and c in cmap]
        for c in b[1:]: parent[find(c)]=find(b[0])
        for c in b: find(c)
    sets={}
    for c in parent: sets.setdefault(find(c),set()).add(c)
    people=max(sets.values(),key=len)
    name=lambda c:{'Smileys & Emotion':'smileys','People & Body':'smileys','Animals & Nature':'nature','Food & Drink':'food','Travel & Places':'travel','Activities':'objects','Objects':'objects','Symbols':'symbols','Flags':'flags'}.get(groups[c],'symbols')
    S={'people':set(people)-TEXT}
    first={}
    for cs in seqs:
        if cs[0] in parent: first.setdefault(find(cs[0]),cs[0])
    for r,m in sets.items():
        if m is not people: S.setdefault('flags' if 0x1F3F3 in m or 0x1F3F4 in m or 0x1F1E6 in m else name(first.get(r,min(m))),set()).update(m-TEXT)
    S['keys']=KEY
    print({k:len(v) for k,v in S.items()}, 'missing from font:',[hex(c) for cs in seqs for c in cs if c not in cmap][:5], 'text-like in people:',[hex(c) for c in people&TEXT])
    json.dump({k:sorted(v) for k,v in S.items()},open('slices.json','w'))
elif STEP == 'cut':
    import sys,json,os
    from fontTools import subset
    from fontTools.ttLib import TTFont
    name,kind=sys.argv[1:3]; S=json.load(open('slices.json'))
    extra=[0x200D,0xFE0F]+(list(range(0xE0020,0xE0080)) if name=='people' else [])
    o=subset.Options(); o.flavor='woff2'; o.layout_features=['*']; o.drop_tables+=(['SVG '] if kind=='colr' else ['COLR','CPAL']); o.notdef_outline=False; o.name_IDs=[0,1,2,5,13,14]
    f=subset.load_font('dl/NotoColorEmoji-Regular.ttf',o); s=subset.Subsetter(o); s.populate(unicodes=S[name]+extra); s.subset(f)
    os.makedirs('out',exist_ok=True); p=f'out/noto-color-emoji-{name}{"-svg" if kind=="svg" else ""}.woff2'; subset.save_font(f,p,o); print(p,os.path.getsize(p)//1024,'KB')
elif STEP == 'css':
    exec(CSS)
