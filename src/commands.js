
import { InlineKeyboard } from "grammy"

const cooldowns = new Map()
const COOLDOWN_MS = 5000

function normalizePhone(text) {
  const value = text.trim()

  // Принимаем только сообщение, состоящее из номера и разделителей.
  if (!/^[\d\s()+.-]+$/.test(value)) return null

  let digits = value.replace(/\D/g, "")

  if (digits.length === 10) {
    digits = "7" + digits
  } else if (digits.length === 11 && digits.startsWith("8")) {
    digits = "7" + digits.slice(1)
  } else if (digits.length !== 11 || !digits.startsWith("7")) {
    return null
  }

  return digits
}

function formatDate(value) {
  if (!value) return "дата не указана"

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "дата не указана"

  return date.toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
  })
}

async function checkPhone(number) {
  const response = await fetch(
    `https://whocalls.app/api/v1/number/${number}`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    },
  )

  if (response.status === 404) {
    return { notFound: true }
  }

  if (response.status === 429) {
    throw new Error("Слишком много запросов. Попробуй немного позже.")
  }

  if (!response.ok) {
    throw new Error(`Сервис проверки ответил с ошибкой ${response.status}.`)
  }

  return response.json()
}

export function registerCommands(bot) {
  bot.command("start", (ctx) =>
    ctx.reply(
      "Привет! Отправь мне номер телефона сообщением, и я проверю публичные сведения о жалобах на спам-звонки.\n\n/help — помощь",
      {
        reply_markup: new InlineKeyboard().text("Помощь", "help"),
      },
    ),
  )

  bot.command("help", (ctx) =>
    ctx.reply(
      "Как пользоваться:\n\n" +
      "Просто отправь номер телефона, например:\n" +
      "+7 900 123-45-67\n\n" +
      "Я покажу доступные публичные сведения о жалобах и отзывах.\n\n" +
      "Важно: отзывы не доказывают мошенничество, а номер звонящего может быть подменён.",
    ),
  )

  bot.command("ping", (ctx) => ctx.reply("Бот работает."))

  bot.command("id", (ctx) =>
    ctx.reply(`Chat ID: ${ctx.chat.id}\nUser ID: ${ctx.from?.id ?? "unknown"}`),
  )

  bot.callbackQuery("help", async (ctx) => {
    await ctx.answerCallbackQuery()
    await ctx.reply("Отправь номер телефона обычным сообщением — например, +7 900 123-45-67.")
  })

  bot.callbackQuery("ping", (ctx) =>
    ctx.answerCallbackQuery({ text: "Бот работает." }),
  )

  bot.on("message:text", async (ctx) => {
    const number = normalizePhone(ctx.message.text)

    // Обычный текст, который не похож на номер, не проверяем.
    if (!number) return

    const userId = ctx.from?.id ?? ctx.chat.id
    const now = Date.now()
    const previous = cooldowns.get(userId) ?? 0

    if (now - previous < COOLDOWN_MS) {
      await ctx.reply("Подожди несколько секунд перед следующей проверкой.")
      return
    }

    cooldowns.set(userId, now)

    await ctx.reply("Проверяю номер по открытым источникам…")

    try {
      const data = await checkPhone(number)

      if (data.notFound) {
        await ctx.reply(
          `По номеру +${number} в сервисе пока нет данных.\n` +
          "Это не означает, что номер безопасен.",
        )
        return
      }

      const verdict = data.verdict ?? {}
      const evidence = data.evidence ?? {}
      const sources = Array.isArray(evidence.sources)
        ? evidence.sources
        : []

      const sourceLines = sources.slice(0, 8).map((source) => {
        const count = source.count != null
          ? ` — ${source.count} сообщений`
          : ""

        const latest = source.latest_at
          ? `; последнее: ${formatDate(source.latest_at)}`
          : ""

        return `• ${source.source ?? source.kind ?? "Источник"}${count}${latest}`
      })

      const result = [
        `Проверка номера: +${number}`,
        "",
        `Оценка сервиса: ${verdict.label ?? "нет данных"}`,
        `Код оценки: ${verdict.code ?? "не указан"}`,
        `Сила свидетельств: ${evidence.strength ?? "нет данных"} из 5`,
        `Проверенные данные: ${evidence.verified === true ? "да" : "не подтверждены"}`,
        "",
        `Источники (${sources.length}):`,
        ...(sourceLines.length ? sourceLines : ["• Источники не указаны"]),
        "",
        data.summary ? `Сводка: ${data.summary}` : "",
        "",
        "Важно: жалобы и отзывы пользователей не доказывают мошенничество. Номер звонящего может быть подменён. Отсутствие жалоб не гарантирует безопасность.",
        "",
        "Источник: whocalls.app",
      ].filter(Boolean).join("\n")

      await ctx.reply(result)
    } catch (error) {
      console.error("Phone check error:", error)
      await ctx.reply(
        `Не удалось проверить номер: ${error.message ?? "неизвестная ошибка"}`,
      )
    }
  })
}
