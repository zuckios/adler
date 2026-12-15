# ADLER: сайт и оплата — передача разработчику

Состав репозитория:
- корень — готовый статический сайт, сборка не нужна (`index.html`, `pay.html`, `manager.html`, `config.js`, `pay.css`, `kino.js`, `kino.css`, `img/`). Видео над сайтом: `kino.js`, длительность и момент открытия сайта задают `PLAN` и `OPEN`.
- Цены (15.12.2026): массив `PRICES` в `index.html`, взяты из «Adler Каталог 2026 Premium», в сумах с НДС, в том же порядке, что модели. Чтобы скрыть цены, поставьте `SHOW_PRICES=false`.
- `deploy/worker.js` — сервер (Cloudflare Worker + база D1): заявки в Telegram, заказы, Payme Merchant API, Click SHOP API.

Состояние на 14.12.2026: сайт работает на https://adler-premium.uz (хостинг Vercel). Логика оплаты проверена на тестовом сервере с SQLite. На настоящем Cloudflare D1, в песочнице Payme и с реальным Click ещё не запускалась. Ключей в репозитории нет, их даёт владелец.

Домен уже подключён к Vercel, DNS менять не нужно. В Cloudflare размещается только сервер оплаты (Worker) по адресу workers.dev. Папка `deploy/` и `README.md` на сайт не попадают (см. `.vercelignore`).

## Как загрузить обновление
1. Распакуйте архив и положите его содержимое в корень репозитория `zuckios/adler` с заменой файлов (`index.html` должен остаться в корне), затем commit и push в main.
2. Если проект Vercel не связан с репозиторием, опубликуйте эту же папку вручную. Сборка не нужна.
3. Проверьте на сайте: видео играет на весь экран, через 6 секунд поднимается, под ним открывается каталог.
4. Заявки с сайта и оплата заработают только после запуска сервера (ниже) и указания его адреса в `config.js`.

Для видео страница загружает библиотеку three.js 0.170.0 с cdn.jsdelivr.net. Если она недоступна, сайт открывается без видео.

# Запуск оплаты на adler-premium.uz

Пароли, ключи и токены вводите только в Cloudflare. Не присылайте их в чат и не пишите в файлы сайта.

## 1. Сервер в Cloudflare
1. **Workers & Pages → Create → Worker**. Имя: `adler-api`. Нажмите **Deploy**.
2. **Edit code**: удалите пример, вставьте весь текст из `deploy/worker.js`, нажмите **Deploy**.
3. **Storage & Databases → D1 → Create**. Имя: `adler-orders`.
4. В Worker `adler-api`: **Settings → Bindings → Add → D1 database**. Имя переменной: `DB`, база: `adler-orders`.
5. **Settings → Variables and Secrets**, добавьте:

| Имя | Тип | Что вписать |
|---|---|---|
| `ADMIN_KEY` | Secret | Придумайте длинный пароль менеджера, от 16 символов |
| `PAYME_KEY` | Secret | Для проверки — TEST_KEY кассы, потом боевой ключ |
| `CLICK_SECRET_KEY` | Secret | SECRET_KEY сервиса из Click |
| `BOT_TOKEN` | Secret | Токен Telegram-бота |
| `SITE_URL` | Text | `https://adler-premium.uz` |
| `ALLOWED_ORIGIN` | Text | `https://adler-premium.uz,https://www.adler-premium.uz` |
| `CHAT_ID` | Text | id группы Telegram |
| `PAYME_MERCHANT_ID` | Text | id кассы Payme |
| `PAYME_CHECKOUT` | Text | Для проверки `https://test.paycom.uz`, потом `https://checkout.paycom.uz` |
| `CLICK_MERCHANT_ID` | Text | merchant_id из Click |
| `CLICK_SERVICE_ID` | Text | service_id из Click |
| `SELLER_BANK`, `SELLER_ACCOUNT`, `SELLER_MFO`, `SELLER_DIRECTOR` | Text | Банк, расчётный счёт, МФО, ФИО директора для счёта |

Если проверяете на тестовом адресе vercel.app, временно впишите его в `SITE_URL` и добавьте в `ALLOWED_ORIGIN`.

## 2. Сайт
1. В `config.js` впишите адрес Worker, например `https://adler-api.ВАШ-АККАУНТ.workers.dev`.
2. Отправьте изменение в main. Если проект Vercel связан с этим репозиторием, сайт обновится сам, иначе запустите публикацию вручную.
3. Откройте `/manager.html` и войдите с паролем `ADMIN_KEY`. При первом входе создадутся таблицы базы. **Сделайте это до проверки Payme и Click.**

## 3. Payme
1. В кабинете кассы укажите Endpoint URL: `https://адрес-worker/payme`.
2. Поле счёта (account) должно называться `order_id`, тип счёта — одноразовый. Если у вас другое имя, впишите его в переменную `PAYME_ACCOUNT`.
3. Создайте в `/manager.html` тестовый заказ для физлица и пройдите оба сценария на test.paycom.uz. Номер заказа — `order_id`, сумма — в тийинах (сумы × 100).
4. После проверки замените `PAYME_KEY` на боевой ключ, а `PAYME_CHECKOUT` на `https://checkout.paycom.uz`. **Пока стоит тестовый ключ, клиентам ссылки не отправляйте.**

## 4. Click
1. Попросите менеджера Click указать для сервиса Prepare URL и Complete URL. Оба: `https://адрес-worker/click`.
2. Создайте заказ на маленькую сумму и оплатите его сами.

## 5. Спросите заранее
- **Payme и Click:** максимальная сумма одного платежа и комиссия. Техника стоит миллионы сум, лимит может не позволить оплату картой.
- **Бухгалтер:** ИКПУ и код упаковки для каждого товара.
- **Click:** как формируется фискальный чек. Эта часть для Click в системе не сделана.

## Как работать
1. Заявка с сайта приходит в Telegram.
2. Менеджер согласует цену и наличие, создаёт заказ в `/manager.html` и отправляет ссылку.
3. Физлицо платит через Payme или Click: статус меняется сам, в Telegram приходит уведомление.
4. Юрлицо печатает счёт и платит переводом. Когда деньги придут, менеджер нажимает «Деньги пришли в банк».
5. Возврат Payme делается в кабинете Payme, статус изменится сам. Возврат Click делается в кабинете Click, затем нажмите «Отметить возврат».
