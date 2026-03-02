# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

这是一个基于 **Model Context Protocol (MCP)** 的多引擎联网搜索服务器项目。主要代码位于 `open_websearch/` 目录下。该项目通过网页抓取实现多个搜索引擎（Bing、百度、CSDN等）的搜索功能，无需API密钥，为AI大模型提供联网搜索能力。

## 常用开发命令

### 开发流程
```bash
cd open_websearch          # 进入主项目目录
npm install               # 安装依赖
npm run build             # 构建项目（编译TypeScript到build目录）
npm run dev              # 构建并运行服务（开发模式）
npm start                # 运行已构建的服务
npm run watch            # 监听模式，自动重新编译
npm run inspector        # 使用MCP检查器工具调试
```

### Docker部署
```bash
docker-compose up -d     # 使用Docker Compose启动服务
# 或直接使用Docker
docker run -d --name web-search -p 3000:3000 -e ENABLE_CORS=true -e CORS_ORIGIN=* ghcr.io/aas-ee/open-web-search:latest
```

## 代码架构

### 核心架构模式
- **MCP服务器**：基于 `@modelcontextprotocol/sdk` 实现，支持 StreamableHTTP 和 SSE 两种传输方式
- **模块化搜索引擎**：每个搜索引擎独立实现，统一接口返回 `SearchResult` 类型
- **Express应用**：HTTP服务器，监听3000端口，提供 `/mcp` 和 `/sse` 端点
- **会话管理**：使用 `mcp-session-id` 头部维护客户端会话状态

### 目录结构
```
open_websearch/
├── src/
│   ├── index.ts              # Express应用入口，MCP服务器配置
│   ├── types.ts              # TypeScript类型定义（SearchResult等）
│   ├── tools/
│   │   └── setupTools.ts     # MCP工具注册和搜索逻辑
│   └── engines/              # 搜索引擎模块
│       ├── bing.ts           # Bing搜索引擎
│       ├── baidu.ts          # 百度搜索引擎（当前已注释）
│       ├── baiduSite.ts      # 百度站点搜索
│       ├── getCookie.ts      # Cookie管理
│       ├── csdn/             # CSDN模块
│       │   ├── csdn.ts       # CSDN搜索API
│       │   └── fetchCsdnArticle.ts  # CSDN文章抓取
│       └── linuxdo/          # Linux.do模块
│           ├── linuxdo.ts    # Linux.do搜索
│           └── fetchLinuxDoArticle.ts # Linux.do文章抓取
├── build/                    # TypeScript编译输出目录
├── package.json
├── tsconfig.json            # TypeScript配置（ES2022, Node16模块）
├── docker-compose.yml
└── Dockerfile
```

### 重要实现细节

#### 搜索引擎注册（`src/tools/setupTools.ts`）
- `SUPPORTED_ENGINES`：定义支持的搜索引擎数组
- `engineMap`：搜索引擎名称到实现函数的映射
- `executeSearch()`：核心搜索逻辑，支持多引擎并发搜索
- `distributeLimit()`：智能分配各引擎的结果数量
- **注意**：百度搜索引擎当前被注释，如需启用需取消相关代码注释

#### MCP工具注册
- `fetchLinuxDoArticle`：获取Linux.do文章内容（URL需包含.json）
- `fetchCsdnArticle`：获取CSDN文章内容（URL需包含/article/details/）
- `search`：通用搜索工具（当前已被注释）

#### 传输协议（`src/index.ts`）
- **StreamableHTTP**（推荐）：`POST/GET/DELETE /mcp`，使用 `mcp-session-id` 头部
- **SSE**（向后兼容）：`GET /sse` 建立连接，`POST /messages` 发送消息

### TypeScript配置
- 目标：ES2022
- 模块系统：Node16
- 严格模式启用
- 输出目录：`build/`

## 环境变量

- `ENABLE_CORS`：启用CORS支持（设置为 'true' 启用）
- `CORS_ORIGIN`：CORS允许的来源（默认：'*'）

## 开发注意事项

### 添加新搜索引擎
1. 在 `src/engines/` 创建新的搜索引擎模块
2. 实现搜索函数，签名：`(query: string, limit: number) => Promise<SearchResult[]>`
3. 在 `setupTools.ts` 的 `SUPPORTED_ENGINES` 数组中添加引擎名称
4. 在 `engineMap` 中注册引擎函数

### 调试技巧
- 使用 `npm run inspector` 启动MCP检查器进行交互式调试
- 查看控制台日志，包含会话ID和请求详情
- 搜索失败会在控制台输出错误信息

### 代码规范
- 使用ES模块（`import/export`）
- 异步函数使用 `async/await`
- 错误处理：搜索引擎失败返回空数组，不影响其他引擎
- URL验证使用 `validateArticleUrl()` 函数

## 限制和注意事项

1. **频率限制**：避免短时间内大量搜索请求，可能被搜索引擎屏蔽
2. **HTML结构依赖**：搜索结果解析依赖目标网站的HTML结构，网站改版可能导致失效
3. **法律合规**：仅限个人使用，遵守各搜索引擎服务条款
4. **Linux.do搜索引擎**：当前暂时不可用

## 测试MCP服务器

服务启动后（默认端口3000），可通过以下方式测试：

### Cherry Studio配置
```json
{
  "mcpServers": {
    "web-search": {
      "name": "Web Search MCP",
      "type": "streamableHttp",
      "isActive": true,
      "baseUrl": "http://localhost:3000/mcp"
    }
  }
}
```

### Claude Desktop配置
```json
{
  "mcpServers": {
    "web-search": {
      "transport": {
        "type": "streamableHttp",
        "url": "http://localhost:3000/mcp"
      }
    }
  }
}
```
