// Single raster page. Keep the QR lossless and use the selected physical roll width.
export async function thermalPdf(canvas:HTMLCanvasElement,mm:number){
  const {width,height}=canvas;
  const pixels=canvas.getContext('2d')!.getImageData(0,0,width,height).data;
  const gray=new Uint8Array(width*height);
  for(let i=0;i<gray.length;i++){
    const p=i*4;
    gray[i]=Math.round(0.299*pixels[p]+0.587*pixels[p+1]+0.114*pixels[p+2]);
  }
  const compressed=new Blob([gray]).stream().pipeThrough(new CompressionStream('deflate'));
  const image=await new Response(compressed).arrayBuffer();
  const w=mm*72/25.4,h=w*height/width;
  const size=w.toFixed(3)+' '+h.toFixed(3);
  const commands='q\n'+w.toFixed(3)+' 0 0 '+h.toFixed(3)+' 0 0 cm\n/Receipt Do\nQ\n';
  const parts:BlobPart[]=[];
  const offsets:number[]=[];
  let position=0;
  function write(data:string|ArrayBuffer){
    const bytes=typeof data==='string'?new TextEncoder().encode(data):data;
    position+=bytes.byteLength;
    parts.push(bytes);
  }
  function object(body:string,stream?:ArrayBuffer|string){
    offsets.push(position);
    write(offsets.length+' 0 obj\n<< '+body+' >>\n');
    if(stream){write('stream\n');write(stream);write('\nendstream\n')}
    write('endobj\n');
  }
  write('%PDF-1.4\n');
  object('/Type /Catalog /Pages 2 0 R');
  object('/Type /Pages /Kids [3 0 R] /Count 1');
  object('/Type /Page /Parent 2 0 R /MediaBox [0 0 '+size+'] /Resources << /XObject << /Receipt 4 0 R >> >> /Contents 5 0 R');
  object('/Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
    ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length '+image.byteLength,image);
  object('/Length '+commands.length,commands);
  const xref=position;
  write('xref\n0 6\n0000000000 65535 f \n');
  for(const offset of offsets) write(String(offset).padStart(10,'0')+' 00000 n \n');
  write('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(parts,{type:'application/pdf'});
}
