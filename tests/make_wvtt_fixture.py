"""Minimal unfragmented MP4 index/sample fixture, not a playable video.
Regenerate with Python standard library; media player uses existing fixture.mp4.
"""
from pathlib import Path
from struct import pack
u=lambda *v:pack('>'+'I'*len(v),*v)
def box(t,*parts):
 b=b''.join(parts);return u(8+len(b))+t.encode('ascii')+b
def cue(text):return box('vttc',box('payl',text.encode()),box('sttg',b'align:center'))
ftyp=box('ftyp',b'isom',u(0),b'isom')
ss=[cue('<b>Hello &amp; goodbye</b>'),cue('First')+cue('Second'),box('vtte'),cue('Later')]
mdat=box('mdat',*ss);offset=len(ftyp)+8
mvhd=box('mvhd',u(0,0,0,1000,70000))
tkhd=box('tkhd',u(0,0,0,42,0,70000))
mdhd=box('mdhd',u(0,0,0,1000,70000),pack('>HH',0x15c7,0))
hdlr=box('hdlr',u(0,0),b'subt',bytes(12),b'WebVTT\0')
stsd=box('stsd',u(0,1),box('wvtt',bytes(6),pack('>H',1),box('vttC',b'WEBVTT\n')))
stsz=box('stsz',u(0,0,len(ss),*map(len,ss)))
stsc=box('stsc',u(0,1,1,len(ss),1));stco=box('stco',u(0,1,offset))
stts=box('stts',u(0,4,1,2000,1,3000,1,60000,1,5000))
moov=box('moov',mvhd,box('trak',tkhd,box('mdia',mdhd,hdlr,box('minf',box('stbl',stsd,stsz,stsc,stco,stts)))))
Path(__file__).resolve().parent.joinpath('fixtures/wvtt-index.mp4').write_bytes(ftyp+mdat+moov)
