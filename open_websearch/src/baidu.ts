// server.ts
import express from 'express';
import { searchBaidu } from './engines/baidu.js'; // 你的函数路径
import cors from 'cors';
import { fetchBaiduCookie } from './engines/getCookie.js'
import { searchBaiduSite } from './engines/baiduSite.js';

const app = express();
const port = 3000;

app.use(cors());
app.use(express.json());

/**
 * 定时Cookie更新任务（带失败重试和优雅降级）
 * 边界条件：Cookie获取失败不影响搜索服务正常运行
 */
async function scheduledCookieUpdate() {
  try {
    const now = new Date(Date.now()).toLocaleString();
    console.log(now, ' [定时任务] 开始获取百度 Cookie...');

    // 调用增强的Cookie获取函数
    const result = await fetchBaiduCookie();

    if (result.success) {
      console.log(now, ' [定时任务] ✅ 获取成功:', result.message);
    } else {
      console.log(now, ' [定时任务] ⚠️  获取失败:', result.message);
      // 注意：即使Cookie获取失败，服务仍然继续运行
      // 搜索功能会降级使用不带Cookie的请求
    }
  } catch (err) {
    const now = new Date(Date.now()).toLocaleString();
    console.log(now, ' [定时任务] ❌ 异常错误:', err instanceof Error ? err.message : String(err));
    // 不抛出异常，确保服务继续运行
  }
}

// 每 1 小时执行一次（从10小时改为1小时，更频繁更新）
const COOKIE_UPDATE_INTERVAL = 1 * 60 * 60 * 1000;
let cookieUpdateTimer: NodeJS.Timeout | null = null;

/**
 * 启动Cookie更新定时器
 */
function startCookieUpdateScheduler() {
  // 清除已有的定时器（如果存在）
  if (cookieUpdateTimer) {
    clearInterval(cookieUpdateTimer);
  }

  // 容器或服务启动时延迟执行一次（等待服务完全启动）
  setTimeout(() => {
    scheduledCookieUpdate();
  }, 5000); // 延迟5秒执行

  // 设置定时任务
  cookieUpdateTimer = setInterval(scheduledCookieUpdate, COOKIE_UPDATE_INTERVAL);
  console.log('✅ Cookie更新定时器已启动，间隔:', COOKIE_UPDATE_INTERVAL / 1000 / 60, '分钟');
}

// 启动定时器
startCookieUpdateScheduler();

app.get('/search', async (req, res) => {
  console.log("============ search begin ============")
  const start = Date.now();
  const query = req.query.q as string;
  const limit = parseInt(req.query.limit as string || '10', 10);
  console.log("query: ", query)
  console.log("limit: ", limit)
  if (!query) {
    console.log('Error during Baidu search: Missing "q" query parameter');
    return res.status(400).json({ error: 'Missing "q" query parameter' });
  }
  try {
    const results = await searchBaidu(query, limit);
    // console.log("result: ", results)
    // console.log("Error: service testing")
    const end = Date.now();
    const duration = end - start;
    console.log(`耗时: ${duration} ms`);
    console.log("============ search end ============")
    res.json(results);
  } catch (err: any) {
    console.log('Error during Baidu search:', JSON.stringify(err));
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.get('/search/site', async (req, res) => {
  console.log("============ search site begin ============")
  const start = Date.now();
  let query = req.query.q as string;
  let site = req.query.site as string;
  const limit = parseInt(req.query.limit as string || '10', 10);
  if (!site) {
    console.log('Error during Baidu search site: Missing "site" query parameter');
    return res.status(400).json({ error: 'Missing "site" query parameter' });
  }
  if (!query) {
    console.log('Error during Baidu search site: Missing "q" query parameter');
    return res.status(400).json({ error: 'Missing "q" query parameter' });
  }
  query = 'site:' + site + ' ' + query 
  console.log("query: ", query)
  console.log("limit: ", limit)
  try {
    const results = await searchBaiduSite(query, limit);
    // console.log("result: ", results)
    // console.log("Error: service testing")
    const end = Date.now();
    const duration = end - start;
    console.log(`耗时: ${duration} ms`);
    console.log("============ search site end ============")
    res.json(results);
  } catch (err: any) {
    console.log('Error during Baidu search site:', JSON.stringify(err));
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.listen(port, '0.0.0.0', () => {
  console.log(`✅ Baidu search API server running at http://0.0.0.0:${port}`);
});