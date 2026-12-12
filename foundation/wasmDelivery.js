/**
 * Compile an immutable gzip payload without depending on CDN Content-Encoding.
 * The fallback serves the official uncompressed WASM to old browsers and
 * recovers from a failed compressed fetch, decompression or compilation.
 */
export async function loadWasmModule(compressedUrl, rawUrl, {
  fetchFn=globalThis.fetch,
  Decompress=globalThis.DecompressionStream,
  wasm=globalThis.WebAssembly
}={}){
  const fetchChecked=async url=>{
    const response=await fetchFn(url,{credentials:'same-origin'});
    if(!response.ok)throw new Error('WASM_HTTP_'+response.status);
    return response;
  };
  const compile=async response=>{
    if(typeof wasm.compileStreaming==='function' && response.headers.get('content-type')==='application/wasm'){
      return wasm.compileStreaming(response);
    }
    return wasm.compile(await response.arrayBuffer());
  };
  if(typeof Decompress==='function'){
    try{
      const response=await fetchChecked(compressedUrl);
      if(!response.body)throw new Error('WASM_STREAM_UNAVAILABLE');
      const stream=response.body.pipeThrough(new Decompress('gzip'));
      return await compile(new Response(stream,{headers:{'Content-Type':'application/wasm'}}));
    }catch(error){
      // Do not swallow the raw retry's own error; surface it to the engine.
      console.warn('Compressed WASM unavailable, using official binary',error);
    }
  }
  return compile(await fetchChecked(rawUrl));
}
