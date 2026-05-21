FROM node:18-alpine

WORKDIR /app

# 先拷贝 package 文件，利用 Docker 缓存层加速构建
COPY package.json package-lock.json ./
RUN npm ci --production

# 拷贝应用代码（不包含 images/ 和 data/，它们通过 volume 挂载）
COPY index.html ./
COPY server.js ./

# 把默认数据模板打包进镜像（volume 挂载会覆盖 /app/data，所以放到独立目录）
COPY data/cards.json /app/templates/cards.json

# images 和 data 目录由 volume 挂载，这里仅创建占位目录确保启动不报错
RUN mkdir -p images data

EXPOSE 3000

CMD ["node", "server.js"]
