// Trusted local operator starts an isolated, short-lived browser workspace.
import {chromium} from 'playwright';
import {createScreenServer} from './http-server.mjs';
import {localBrowserProvider} from './local-browser.mjs';

export async function runDesk({host = "127.0.0.1",pageHTML} = {}) {
  const token = process.env.AGENTSCAPE_SCREEN_TOKEN;
  if (!token || token.length < 24) throw new Error('Set AGENTSCAPE_SCREEN_TOKEN (at least 24 characters)');
  const port = Number(process.env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new TypeError('Invalid PORT');
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || undefined});
  let service;
  try {
    service = createScreenServer(localBrowserProvider(browser,{pageHTML}),{
      authenticate: req => req.headers.authorization === 'Bearer ' + token ? {owner:'desk',input:true} : null,
    });
    await new Promise((resolve,reject) => service.server.once('error',reject).listen(port,host,resolve));
    console.log('Desk browser listening on ' + host + ':' + port + ' (authenticated).');
    await new Promise(resolve => { process.once('SIGINT',resolve);process.once('SIGTERM',resolve); });
  } finally { try {await service?.close();} finally {await browser.close();} }
}
