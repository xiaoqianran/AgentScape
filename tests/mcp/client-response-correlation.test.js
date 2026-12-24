import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { toWebRequest } from '@modelcontextprotocol/node';
import { worldOperationRequestSchema } from '../../application/scene/WorldOperationProtocol.js';
import { connect } from '../../sdk/engine/client.mjs';

it('rejects mismatched successful operation echoes without rewriting them or rejecting valid new world IDs', async () => {
  const token = randomUUID(), worldSessionId = randomUUID(), requestId = randomUUID();
  const request = { version: 1, operation: 'object.remove', worldSessionId, requestId, params: { id: 'cup' } };
  let answer;
  const http = createServer(async (req, res) => {
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'correlation-fixture', version: '1' });
      server.registerTool('world_operation_execute', {
        description: 'Correlation fixture', inputSchema: worldOperationRequestSchema
      }, async () => ({ content: [{ type: 'text', text: JSON.stringify(answer) }] }));
      return server;
    });
    res.on('close', () => handler.close().catch(() => {}));
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const response = await handler.fetch(await toWebRequest(req, body), { parsedBody: body });
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  let client;
  try {
    await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
    client = await connect({ url: 'http://127.0.0.1:' + http.address().port + '/mcp', token });
    const success = { version: 1, operation: request.operation, ok: true, worldSessionId, requestId, data: {} };
    const call = (input = request) => client.call('world_operation_execute', input);
    answer = success;
    expect(await call()).toEqual(success);
    for (const changed of [
      { operation: 'world.close' }, { requestId: randomUUID() }, { worldSessionId: randomUUID() },
      { requestId: undefined }, { worldSessionId: undefined }
    ]) {
      answer = { ...success, ...changed };
      await expect(call()).rejects.toMatchObject({ code: 'INVALID_OPERATION_RESULT' });
    }
    answer = { version: 1, operation: 'world.create', ok: true, data: { worldSessionId: randomUUID() } };
    expect(await call({ version: 1, operation: 'world.create', params: {} })).toEqual(answer);
    answer = { ...answer, worldSessionId: randomUUID() };
    await expect(call({ version: 1, operation: 'world.create', params: {} })).rejects.toMatchObject({ code: 'INVALID_OPERATION_RESULT' });
    answer = { version: 1, operation: 'world.restore', requestId, ok: true, data: { worldSessionId: randomUUID() } };
    expect(await call({ version: 1, operation: 'world.restore', requestId, params: { saveId: randomUUID() } })).toEqual(answer);
    answer = { version: 1, operation: null, ok: false, error: { code: 'INVALID_ARGUMENTS' } };
    await expect(call()).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', details: answer });
  } finally {
    await client?.close();
    http.closeAllConnections();
    await new Promise(resolve => http.close(resolve));
  }
}, 20000);
