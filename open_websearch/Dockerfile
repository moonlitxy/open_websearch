FROM mcr.microsoft.com/playwright:v1.54.1-jammy

# 设置工作目录
WORKDIR /app

# 复制依赖文件
COPY package*.json ./

# 安装依赖（包括 playwright）
RUN npm ci || npm install && npm cache clean --force

# 拷贝源码
COPY . .

# 构建项目
RUN npm run build

# 使用非 root 用户
# Playwright 镜像内置安全用户
USER pwuser  

# 暴露端口
EXPOSE 3000

# 设置环境变量
ENV NODE_ENV=production

# 启动命令
CMD ["node", "build/baidu.js"]