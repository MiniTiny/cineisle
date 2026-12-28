from pathlib import Path
import hashlib,json,math,struct,zlib
import argparse
parser=argparse.ArgumentParser(description='Generate native default-budget fonts under an ignored test output directory')
parser.add_argument('--input',type=Path,default=Path(__file__).resolve().parent.parent/'fixtures/ass-color-budget/sbix.ttf')
parser.add_argument('--output',type=Path,required=True)
args=parser.parse_args()
base=args.input.read_bytes()
assert hashlib.sha256(base).hexdigest()=='723e2cb59fa7c319f3a37ea60129db3283ace58d53a8b48a88069b727cf8d443'
n=struct.unpack_from('>H',base,4)[0]
tables={base[12+i*16:16+i*16]:base[o:o+length]for i in range(n)for _,o,length in[struct.unpack_from('>III',base,16+i*16)]}
glyphs=struct.unpack_from('>H',tables[b'maxp'],4)[0]
def checksum(data):
    data+=b'\0'*(-len(data)%4)
    return sum(struct.unpack('>'+str(len(data)//4)+'I',data))&0xffffffff
def sfnt(values):
    t=dict(values);t.pop(b'DSIG',None);t[b'head']=t[b'head'][:8]+b'\0'*4+t[b'head'][12:]
    n=len(t);power=1<<(n.bit_length()-1);directory=b'';body=bytearray();positions={}
    for tag,value in sorted(t.items()):
        offset=12+16*n+len(body);positions[tag]=offset
        directory+=tag+struct.pack('>III',checksum(value),offset,len(value));body+=value+b'\0'*(-len(value)%4)
    out=bytearray(struct.pack('>IHHHH',0x10000,n,power*16,int(math.log2(power)),n*16-power*16)+directory+body)
    struct.pack_into('>I',out,positions[b'head']+8,(0xb1b0afba-checksum(out))&0xffffffff)
    assert checksum(out)==0xb1b0afba
    return bytes(out),positions
def chunk(kind,data):return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data))
def png(w,h,exact=None):
    image=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,6,0,0,0))
    tail=chunk(b'IDAT',zlib.compress((b'\0'+bytes([200,100,50,128])*w)*h,9))+chunk(b'IEND',b'')
    if exact is not None:
        count=exact-len(image)-len(tail)-12;assert count>=0
        image+=chunk(b'vpAg',b'\0'*count) # unknown ancillary/private/safe-to-copy, deliberately skipped
    image+=tail
    assert exact is None or len(image)==exact
    return image
def make(fmt,w,h,record_size=None):
    header={'sbix':8,'17':9,'18':12,'19':4}[fmt]
    data=png(w,h,None if record_size is None else record_size-header);t=dict(tables)
    for tag in [b'sbix',b'CBDT',b'CBLC',b'glyf',b'loca']:t.pop(tag,None)
    if fmt=='sbix':
        record=struct.pack('>hh4s',0,0,b'png ')+data
        start=4+4*(glyphs+1)
        offsets=[start if i<=1 else start+len(record)for i in range(glyphs+1)]
        t[b'sbix']=struct.pack('>HHII',1,1,1,12)+struct.pack('>HH',32,72)+struct.pack('>'+str(glyphs+1)+'I',*offsets)+record
        font,pos=sfnt(t);offset=pos[b'sbix']+12+start
    else:
        small=struct.pack('>BBbbB',h,w,0,32,w);big=struct.pack('>BBbbBbbB',h,w,0,32,w,0,32,h)
        record=(small if fmt=='17'else big if fmt=='18'else b'')+struct.pack('>I',len(data))+data
        sub=struct.pack('>HHII',2,19,4,len(record))+big if fmt=='19'else struct.pack('>HHIII',1,int(fmt),4,0,len(record))
        index=struct.pack('>HHI',1,1,8)+sub
        line=bytes([32,0,w,1,0,0,0,0,0,0,0,0])
        size=struct.pack('>IIII',56,len(index),1,0)+line+line+struct.pack('>HHBBBB',1,1,32,32,32,1)
        t[b'CBLC']=struct.pack('>II',0x30000,1)+size+index;t[b'CBDT']=struct.pack('>I',0x30000)+record
        font,pos=sfnt(t);offset=pos[b'CBDT']+4
    assert record_size is None or len(record)==record_size
    return font,len(record),offset
out=args.output.resolve();out.mkdir(parents=True);rows=[]
for fmt in ['sbix','17','18','19']:
    for stage in ['encoded','allocation','pixels']:
        w,h=(1920,1080)if fmt=='sbix'else(255,255)
        if stage!='pixels':w=h=32
        font,length,offset=make(fmt,w,h,33554432 if stage=='encoded'else None)
        name=fmt+'-'+stage+'.ttf';(out/name).write_bytes(font)
        rows.append(dict(file=name,format=fmt,stage=stage,width=w,height=h,recordBytes=length,
                         recordOffset=offset,fontBytes=len(font),sha256=hashlib.sha256(font).hexdigest()))
(out/'manifest.json').write_text(json.dumps(dict(sourceSha256=hashlib.sha256(base).hexdigest(),
    method='stdlib checksummed SFNT with sbix/CBLC/CBDT records;constant RGBA200/100/50/128;32MiB encoded records padded with skippable ancillary chunk;generated only under ignored audit directory',rows=rows),indent=2)+'\n')
print('Generated12fonts for independent exact production FT budgets')
