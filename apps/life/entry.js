import './style.css';
if(new URLSearchParams(location.search).get('mode')==='host'){
  const {mountHostedLife}=await import('./HostedLife.js');
  mountHostedLife();
}else{
  const link=document.createElement('a');link.href='?mode=host';link.textContent='连接本机持久宿主';
  document.querySelector('header').append(link);
  if(location.hash==='#music-hall')document.body.dataset.arrival='music-hall';
  try { await import('./main.js'); }
  catch(error) {
    delete document.body.dataset.arrival;
    document.getElementById('status').textContent='启动失败：'+error.message;
    throw error;
  }
}
