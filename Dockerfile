FROM oven/bun:1.5.0
WORKDIR /app
COPY railway ./railway
COPY src ./src
CMD ["bun", "railway/bot.ts"]
