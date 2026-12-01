"""Derive the fixed nonzero-advance color fixture using only SFNT operations."""
import argparse
import hashlib
import struct
from pathlib import Path

def checksum(data):
    data += b'\0' * (-len(data) % 4)
    return sum(struct.unpack('>' + str(len(data)//4) + 'I', data)) & 0xffffffff

def fixture(base):
    if hashlib.sha256(base).hexdigest() != '723e2cb59fa7c319f3a37ea60129db3283ace58d53a8b48a88069b727cf8d443':
        raise ValueError('fixed source color fixture mismatch')
    tables = {base[12+16*i:16+16*i]:base[off:off+size] for i in range(struct.unpack_from('>H',base,4)[0])
              for _,off,size in [struct.unpack_from('>III',base,16+16*i)]}
    advance = struct.unpack_from('>H', tables[b'head'], 18)[0]
    if struct.unpack_from('>H',tables[b'hhea'],34)[0] < 2:
        raise ValueError('expected glyph1 horizontal metric')
    metrics = bytearray(tables[b'hmtx']);struct.pack_into('>H',metrics,4,advance);tables[b'hmtx']=bytes(metrics)
    family='BudgetConsumerAdvance'.encode('utf-16-be')
    tables[b'name']=struct.pack('>HHH',0,1,18)+struct.pack('>HHHHHH',3,1,0x409,1,len(family),0)+family
    tables[b'head']=tables[b'head'][:8]+b'\0'*4+tables[b'head'][12:]
    count=len(tables);power=1<<(count.bit_length()-1);header=struct.pack('>IHHHH',0x10000,count,16*power,power.bit_length()-1,16*(count-power))
    directory=b'';body=b'';head_offset=0
    for tag,data in sorted(tables.items()):
        offset=12+16*count+len(body);directory+=tag+struct.pack('>III',checksum(data),offset,len(data));body+=data+b'\0'*(-len(data)%4)
        if tag==b'head':head_offset=offset
    result=bytearray(header+directory+body);struct.pack_into('>I',result,head_offset+8,(0xb1b0afba-checksum(result))&0xffffffff)
    if checksum(result)!=0xb1b0afba:raise ValueError('derived SFNT checksum mismatch')
    return bytes(result)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path);parser.add_argument('output',type=Path);parser.add_argument('--check',action='store_true');args=parser.parse_args()
    data=fixture(args.source.read_bytes())
    if args.check:
        if args.output.read_bytes()!=data:raise ValueError('derived color advance fixture changed')
    else:args.output.write_bytes(data)
    print('Fixed nonzero-advance color fixture verified')

if __name__=='__main__':main()
