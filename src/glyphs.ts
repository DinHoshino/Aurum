// A 5 × 7 bit font. Each seven-row bitmap is one actual ASCII code point.
// The atlas has a one-pixel gutter on every side, with no system font dependency.
const glyphs:Record<string,number[]>={
  '.':[0,0,0,0,0,4,4],
  ':':[0,4,4,0,4,4,0],
  '-':[0,0,0,31,0,0,0],
  '+':[0,4,4,31,4,4,0],
  '=':[0,0,31,0,31,0,0],
  '/':[1,1,2,4,8,16,16],
  '*':[0,17,10,31,10,17,0],
  'x':[0,0,17,10,4,10,17],
  '<':[2,4,8,16,8,4,2],
  '>':[8,4,2,1,2,4,8],
  '|':[4,4,4,4,4,4,4],
  '$':[4,15,20,14,5,30,4],
  'o':[0,0,14,17,17,17,14],
  'X':[17,17,10,4,10,17,17],
  'O':[14,17,17,17,17,17,14],
  'S':[15,16,16,14,1,1,30],
  '%':[25,25,2,4,8,19,19],
  'A':[14,17,17,31,17,17,17],
  '&':[12,18,20,8,21,18,13],
  'H':[17,17,17,31,17,17,17],
  '#':[10,10,31,10,31,10,10],
  'M':[17,27,21,21,17,17,17],
  '@':[14,17,23,21,23,16,14],
  'B':[30,17,17,30,17,17,30],
  '0':[14,17,19,21,25,17,14],
  '1':[4,12,4,4,4,4,14],
  '8':[14,17,17,14,17,17,14],
  '[':[14,8,8,8,8,8,14],
  ']':[14,2,2,2,2,2,14],
  'V':[17,17,17,17,17,10,4],
  '^':[4,10,17,0,0,0,0],
  '!':[4,4,4,4,4,0,4],
}
// Explicit order since JS iterates number-like property keys first.
export const alphabet='.:-+=/*x<>|$oXOS%A&H#M@B018[]V^!'
export function glyphAtlas(){
  const width=7*alphabet.length,height=9
  const pixels=new Uint8Array(width*height)
  for(let i=0;i<alphabet.length;i++){
    glyphs[alphabet[i]].forEach((bits,y)=>{
      for(let x=0;x<5;x++)if(bits&(16>>x))pixels[(y+1)*width+i*7+x+1]=255
    })
  }
  return {pixels,width,height}
}
