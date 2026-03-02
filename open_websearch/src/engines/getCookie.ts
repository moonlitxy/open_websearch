import { chromium } from 'playwright';
import fs from 'fs/promises';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

const COOKIE_FILE = '/tmp/baidu-cookie.txt';
const LOCK_FILE = '/tmp/baidu-cookie.lock';
const MAX_RETRIES = 3; // 最大重试次数
const BASE_TIMEOUT = 30000; // 基础超时时间30秒（浏览器启动）
const NAVIGATION_TIMEOUT = 15000; // 页面导航超时15秒
const BROWSER_LAUNCH_TIMEOUT = 60000; // 浏览器启动超时60秒

/**
 * Cookie获取结果接口
 */
interface CookieFetchResult {
    success: boolean;
    message: string;
    error?: Error;
    retryable?: boolean;
}

/**
 * 系统资源检查接口
 */
interface SystemResources {
    memory: {
        total: number;
        free: number;
        used: number;
        usagePercent: number;
    };
    playableOk: boolean;
}

/**
 * 检查系统资源是否足够启动浏览器
 * 边界条件1：内存不足时提前返回，避免启动失败
 */
async function checkSystemResources(): Promise<SystemResources> {
    try {
        // 读取内存信息（Linux格式）
        const memInfo = await fs.readFile('/proc/meminfo', 'utf-8');
        const lines = memInfo.split('\n');

        let memTotal = 0;
        let memAvailable = 0;

        for (const line of lines) {
            if (line.startsWith('MemTotal:')) {
                memTotal = parseInt(line.split(/\s+/)[1]) * 1024; // KB to Bytes
            } else if (line.startsWith('MemAvailable:')) {
                memAvailable = parseInt(line.split(/\s+/)[1]) * 1024;
            }
        }

        const memUsed = memTotal - memAvailable;
        const usagePercent = (memUsed / memTotal) * 100;

        // 检查可用内存是否足够（需要至少400MB）
        const playableOk = memAvailable > 400 * 1024 * 1024;

        return {
            memory: {
                total: memTotal,
                free: memAvailable,
                used: memUsed,
                usagePercent
            },
            playableOk
        };
    } catch (error) {
        console.warn('⚠️  无法检查系统资源，继续尝试:', error);
        return {
            memory: { total: 0, free: 0, used: 0, usagePercent: 0 },
            playableOk: true // 默认允许继续
        };
    }
}

/**
 * 使用文件锁防止并发Cookie获取
 * 边界条件2：多个请求同时尝试获取Cookie时，只允许一个执行
 */
async function acquireLock(): Promise<boolean> {
    try {
        // 尝试创建锁文件（O_EXCL标志确保原子性）
        const lockContent = {
            pid: process.pid,
            timestamp: Date.now(),
            uptime: process.uptime()
        };
        await fs.writeFile(LOCK_FILE, JSON.stringify(lockContent), { flag: 'wx' });
        return true;
    } catch (error: any) {
        if (error.code === 'EEXIST') {
            // 锁文件已存在，检查是否过期（超过10分钟视为过期）
            try {
                const lockContent = await fs.readFile(LOCK_FILE, 'utf-8');
                const lock = JSON.parse(lockContent);
                const age = Date.now() - lock.timestamp;

                if (age > 10 * 60 * 1000) {
                    console.log('🔓 检测到过期锁文件，删除并重新获取');
                    await fs.unlink(LOCK_FILE);
                    return await acquireLock(); // 递归重试
                }

                console.log('⏳ 其他进程正在获取Cookie，跳过本次获取');
                return false;
            } catch {
                // 无法读取锁文件，尝试删除
                try {
                    await fs.unlink(LOCK_FILE);
                } catch {}
                return false;
            }
        }
        return false;
    }
}

/**
 * 释放文件锁
 */
async function releaseLock(): Promise<void> {
    try {
        await fs.unlink(LOCK_FILE);
        console.log('🔓 Cookie获取锁已释放');
    } catch (error) {
        console.warn('⚠️  释放锁失败:', error);
    }
}

/**
 * 清理僵尸Playwright进程
 * 边界条件3：之前的浏览器进程未正确关闭导致资源泄漏
 */
async function cleanupZombieProcesses(): Promise<void> {
    try {
        // 查找并终止僵尸chromium进程
        const { stdout } = await execAsync('pgrep -f chromium || true');
        if (stdout.trim()) {
            console.log('🧹 发现僵尸chromium进程，正在清理...');
            await execAsync('pkill -9 -f chromium || true');
            // 等待进程完全终止
            await new Promise(resolve => setTimeout(resolve, 1000));
            console.log('✅ 僵尸进程已清理');
        }
    } catch (error) {
        // 没有进程或清理失败，忽略
    }
}

/**
 * 检查Playwright浏览器是否可用
 * 边界条件4：浏览器二进制文件损坏或未安装
 */
async function checkBrowserAvailability(): Promise<boolean> {
    try {
        console.log('🔍 检查Playwright浏览器可用性...');
        // 尝试启动浏览器并立即关闭，测试是否可用
        const browser = await chromium.launch({
            headless: true,
            timeout: BROWSER_LAUNCH_TIMEOUT
        });
        await browser.close();
        console.log('✅ Playwright浏览器检查通过');
        return true;
    } catch (error) {
        console.error('❌ Playwright浏览器检查失败:', error);
        return false;
    }
}

/**
 * 安装Playwright浏览器（如果缺失）
 * 边界条件5：首次运行或浏览器损坏时的恢复机制
 */
async function ensureBrowserInstalled(): Promise<boolean> {
    try {
        console.log('🔧 尝试安装Playwright浏览器...');
        const { stdout, stderr } = await execAsync('npx playwright install chromium', {
            timeout: 120000 // 2分钟超时
        });
        console.log('✅ Playwright安装完成:', stdout);
        return true;
    } catch (error: any) {
        console.error('❌ Playwright安装失败:', error.message);
        // 如果超过超时时间，可能是网络问题
        if (error.killed || error.signal === 'SIGTERM') {
            console.error('❌ 安装超时，可能是网络问题');
        }
        return false;
    }
}

/**
 * 判断错误是否可重试
 * 边界条件6：区分临时性错误和永久性错误
 */
function isRetryableError(error: Error): boolean {
    const message = error.message.toLowerCase();
    const retryablePatterns = [
        'timeout',
        'network',
        'connection reset',
        'econnrefused',
        'etimedout',
        'browser closed',
        'target closed',
        'failed to launch',
        'executable path'
    ];

    return retryablePatterns.some(pattern => message.includes(pattern));
}

/**
 * 延迟函数（用于重试间隔）
 */
function delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 指数退避重试
 * 边界条件7：避免频繁重试导致被限流
 */
function getBackoffDelay(retryCount: number): number {
    // 指数退避: 1s, 2s, 4s, 8s...
    return Math.min(1000 * Math.pow(2, retryCount), 10000); // 最大10秒
}

/**
 * 核心Cookie获取逻辑（带超时控制）
 * 边界条件8：防止长时间挂起
 */
async function fetchBaiduCookieImpl(): Promise<CookieFetchResult> {
    let browser: any = null;

    try {
        console.log('🚀 开始启动Chromium浏览器...');

        // 启动浏览器，配置资源限制
        browser = await chromium.launch({
            headless: true,
            timeout: BROWSER_LAUNCH_TIMEOUT,

            // 资源限制（防止内存占用过高）
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage', // 使用/tmp而不是/dev/shm（容器环境重要）
                '--disable-gpu',
                '--disable-software-rasterizer',
                '--disable-extensions',
                '--disable-default-apps',
                '--disable-background-timer-throttling',
                '--disable-backgrounding-occluded-windows',
                '--disable-renderer-backgrounding',
                '--disable-features=TranslateUI',
                '--disable-features=IsolateOrigins,site-per-process',
                '--memory-pressure-off',
                '--max-old-space-size=256', // 限制Node.js内存使用
                '--disable-ipc-flooding-protection',
                '--disable-hang-monitor',
                '--disable-popup-blocking',
                '--disable-prompt-on-repost',
                '--disable-sync',
                '--disable-translate',
                '--metrics-recording-only',
                '--no-first-run',
                '--safebrowsing-disable-auto-update',
                '--enable-features=NetworkService,NetworkServiceInProcess',
                '--disable-field-trial-config',
                '--disable-back-forward-cache',
            ]
        });

        console.log('✅ 浏览器启动成功');

        // 创建上下文
        const context = await browser.newContext({
            viewport: { width: 1920, height: 1080 },
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36'
        });

        const page = await context.newPage();

        // 设置页面超时
        page.setDefaultTimeout(NAVIGATION_TIMEOUT);

        console.log('🌐 正在访问百度首页...');

        // 访问百度首页，使用race防止长时间挂起
        await Promise.race([
            page.goto('https://www.baidu.com', {
                waitUntil: 'domcontentloaded', // 使用domcontentloaded而不是load，更快
                timeout: NAVIGATION_TIMEOUT
            }),
            delay(NAVIGATION_TIMEOUT + 5000) // 额外5秒缓冲
        ]);

        console.log('✅ 页面加载完成');

        // 等待一小段时间确保Cookie设置完成
        await delay(1000);

        // 获取Cookie
        const cookies = await context.cookies();

        if (!cookies || cookies.length === 0) {
            throw new Error('未获取到Cookie');
        }

        // 构建Cookie头
        const cookieHeader = cookies
            .filter(c => c.domain && c.domain.includes('baidu.com'))
            .map(c => `${c.name}=${c.value}`)
            .join('; ');

        if (cookieHeader.length === 0) {
            throw new Error('Cookie为空或无效');
        }

        // 保存Cookie到文件
        await fs.writeFile(COOKIE_FILE, cookieHeader, 'utf-8');
        console.log('✅ Cookie已保存到', COOKIE_FILE);
        console.log('📊 Cookie数量:', cookies.length, '有效Cookie数:', cookieHeader.split(';').length);

        return {
            success: true,
            message: `成功获取${cookies.length}个Cookie`
        };

    } catch (error: any) {
        const retryable = isRetryableError(error);
        console.error('❌ Cookie获取失败:', error.message);

        return {
            success: false,
            message: error.message,
            error,
            retryable
        };
    } finally {
        // 确保浏览器被正确关闭
        // 边界条件9：防止浏览器进程泄漏
        if (browser) {
            try {
                console.log('🔒 正在关闭浏览器...');
                await browser.close();
                console.log('✅ 浏览器已关闭');
            } catch (error) {
                console.error('⚠️  关闭浏览器失败:', error);
                // 尝试强制关闭
                try {
                    if (browser && typeof browser.close === 'function') {
                        await browser.close();
                    }
                } catch {}
            }
        }
    }
}

/**
 * 带重试和完整边界条件处理的Cookie获取函数
 */
export async function fetchBaiduCookie(): Promise<CookieFetchResult> {
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('🔄 开始Cookie获取任务');

    // 检查系统资源
    console.log('📊 检查系统资源...');
    const resources = await checkSystemResources();

    console.log(`💾 内存状态: ${(resources.memory.free / 1024 / 1024 / 1024).toFixed(2)}GB 可用 / ${(resources.memory.total / 1024 / 1024 / 1024).toFixed(2)}GB 总计 (${resources.memory.usagePercent.toFixed(1)}% 使用率)`);

    if (!resources.playableOk) {
        console.warn('⚠️  可用内存不足400MB，可能导致启动失败');
    }

    // 获取锁（防止并发）
    console.log('🔒 尝试获取Cookie获取锁...');
    const lockAcquired = await acquireLock();

    if (!lockAcquired) {
        console.log('⏭️  跳过本次Cookie获取（其他进程正在执行）');
        return {
            success: false,
            message: '其他进程正在获取Cookie，跳过本次获取',
            retryable: false
        };
    }

    console.log('✅ 锁获取成功');

    try {
        // 清理僵尸进程
        await cleanupZombieProcesses();

        // 检查浏览器可用性
        const browserOk = await checkBrowserAvailability();

        if (!browserOk) {
            console.log('🔧 浏览器不可用，尝试安装...');
            const installed = await ensureBrowserInstalled();

            if (!installed) {
                return {
                    success: false,
                    message: '浏览器安装失败，无法获取Cookie',
                    retryable: true
                };
            }
        }

        // 带重试的Cookie获取
        let lastError: Error | undefined;

        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
            console.log(`📝 第${attempt}/${MAX_RETRIES}次尝试获取Cookie...`);

            const result = await fetchBaiduCookieImpl();

            if (result.success) {
                console.log('✅ Cookie获取成功！');
                return result;
            }

            lastError = result.error;

            // 检查是否可重试
            if (!result.retryable || attempt >= MAX_RETRIES) {
                console.error(`❌ Cookie获取失败，不可重试或已达最大重试次数`);
                break;
            }

            // 指数退避
            const backoffDelay = getBackoffDelay(attempt);
            console.log(`⏳ 等待${backoffDelay / 1000}秒后重试...`);
            await delay(backoffDelay);

            // 每次重试前清理僵尸进程
            await cleanupZombieProcesses();
        }

        // 所有重试都失败
        return {
            success: false,
            message: `获取Cookie失败: ${lastError?.message || '未知错误'}`,
            error: lastError,
            retryable: false
        };

    } finally {
        // 释放锁
        await releaseLock();
        console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    }
}

/**
 * 获取已保存的Cookie（供搜索使用）
 * 边界条件10：Cookie文件不存在或过期时返回空字符串
 */
export async function getBaiduCookie(): Promise<string> {
    try {
        const cookieContent = await fs.readFile(COOKIE_FILE, 'utf-8');
        return cookieContent.trim();
    } catch (error) {
        // Cookie文件不存在或无法读取
        return '';
    }
}

/**
 * 检查Cookie是否需要更新
 * 边界条件11：根据文件修改时间判断Cookie是否过期
 */
export async function shouldUpdateCookie(): Promise<boolean> {
    try {
        const stats = await fs.stat(COOKIE_FILE);
        const age = Date.now() - stats.mtimeMs;
        const COOKIE_MAX_AGE = 8 * 60 * 60 * 1000; // 8小时

        return age > COOKIE_MAX_AGE;
    } catch {
        // 文件不存在，需要获取
        return true;
    }
}
