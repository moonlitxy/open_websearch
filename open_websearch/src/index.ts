#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { setupTools } from './tools/setupTools.js';
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from 'express';
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js"
import { randomUUID } from "node:crypto";
import cors from 'cors';

async function main() {
  // 创建 Express 应用
  const app = express();

  const server = new McpServer({
    name: 'web-search',
    version: '0.1.0'
  });


  // ... set up server resources, tools, and prompts ...
  setupTools(server)
  app.use(express.json());

  // 是否启用跨域
  if (process.env.ENABLE_CORS === 'true') {
    app.use(cors({
      origin: process.env.CORS_ORIGIN || '*',
      methods: ['GET', 'POST', 'DELETE'],
    }));
    app.options('*', cors());
  }

  // Store transports for each session type
  const transports = {
    streamable: {} as Record<string, StreamableHTTPServerTransport>,
    sse: {} as Record<string, SSEServerTransport>
  };

  // Handle POST requests for client-to-server communication
  app.post('/mcp', async (req, res) => {
    console.log("req.body  :  ", req.body)

    console.log('req.body.method:', req.body.method);
    console.log('req.body.params?.tool_name:', req.body.params?.tool_name);
    console.log('isInitializeRequest:', isInitializeRequest(req.body));

    // Check for existing session ID
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    console.log("sessionId  :  ", sessionId)
    let transport: StreamableHTTPServerTransport;

    if (sessionId && transports.streamable[sessionId]) {
      console.log("sessionIdExists  :  ", sessionId)
      // Reuse existing transport
      transport = transports.streamable[sessionId];
      await transport.handleRequest(req, res, req.body);
    } else if (!sessionId && isInitializeRequest(req.body)) {
      console.log("sessionInit")
      let resolveInit: (sid: string) => void;
      const initialized = new Promise<string>((resolve) => {
        resolveInit = resolve;
      });
      // New initialization request
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sId) => {
          console.log("✅ Session initialized: ", sId);
          // Store the transport by session ID
          transports.streamable[sId] = transport;
          resolveInit(sId);
        },
        // DNS rebinding protection is disabled by default for backwards compatibility. If you are running this server
        // locally, make sure to set:
        // enableDnsRebindingProtection: true,
        // allowedHosts: ['127.0.0.1'],
      });

      // Clean up transport when closed
      transport.onclose = () => {
        console.log("Delete transport! sessionId: ", transport.sessionId);
        if (transport.sessionId) {
          delete transports.streamable[transport.sessionId];
        }
      };

      console.log("Connecting to the server...");
      await server.connect(transport);
      console.log("Server connected!");
      await transport.handleRequest(req, res, req.body);
      console.log("Send Request..");
      await initialized;
    } else {
      // Invalid request
      res.status(400).json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Bad Request: No valid session ID provided',
        },
        id: null,
      });
      return;
    }
  });

  // Reusable handler for GET and DELETE requests
  const handleSessionRequest = async (req: express.Request, res: express.Response) => {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId || !transports.streamable[sessionId]) {
      res.status(400).send('Invalid or missing session ID');
      return;
    }

    const transport = transports.streamable[sessionId];
    await transport.handleRequest(req, res);
  };

  // Handle GET requests for server-to-client notifications via SSE
  app.get('/mcp', handleSessionRequest);

  // Handle DELETE requests for session termination
  app.delete('/mcp', handleSessionRequest);

  // Legacy SSE endpoint for older clients
  app.get('/sse', async (req, res) => {
    // Create SSE transport for legacy clients
    const transport = new SSEServerTransport('/messages', res);
    transports.sse[transport.sessionId] = transport;

    res.on("close", () => {
      delete transports.sse[transport.sessionId];
    });

    await server.connect(transport);
  });

  // Legacy message endpoint for older clients
  app.post('/messages', async (req, res) => {
    const sessionId = req.query.sessionId as string;
    const transport = transports.sse[sessionId];
    if (transport) {
      await transport.handlePostMessage(req, res, req.body);
    } else {
      res.status(400).send('No transport found for sessionId');
    }
  });

  app.listen(3000 ,'0.0.0.0', () => {
    console.log('Server is running on port 3000')
  })
}

main().catch(console.error);
