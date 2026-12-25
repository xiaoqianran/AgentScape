import './style.css';
if(new URLSearchParams(location.search).get('mode')==='host'){
  const {mountHostedLife}=await import('./HostedLife.js');
  mountHostedLife();
}else{
  const link=document.createElement('a');link.href='?mode=host';link.textContent='连接本机持久宿主';
  document.querySelector('header').append(link);
  await import('./main.js');
}
