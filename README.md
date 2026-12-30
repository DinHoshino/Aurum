<p align="center">
  <img src="docs/images/aurum.png" alt="Aurum — музыкальный плеер для Navidrome на Windows 10 и 11 x64" width="100%">
</p>

<p align="center">
  <a href="https://github.com/DinHoshino/Aurum/releases/tag/v1.7.1"><img src="docs/images/get.svg" alt="Скачать Aurum 1.7.1"></a>&nbsp;
  <a href="https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/Aurum-Preview.mp4"><img src="docs/images/watch.svg" alt="Смотреть видео, 20 секунд"></a>&nbsp;
  <a href="docs/gallery.md"><img src="docs/images/see.svg" alt="16 скриншотов"></a>&nbsp;
  <a href="docs/guide.md"><img src="docs/images/read.svg" alt="Руководство"></a>&nbsp;
  <a href="README.en.md"><img src="docs/images/en.svg" alt="English"></a>
</p>

**Aurum** собирает музыку с двух серверов Navidrome в одну медиатеку. Ставьте лайки, пропускайте треки и слушайте любимые до конца. «Моя волна» учитывает эти действия и меняет очередь прямо во время прослушивания.

[![Моя волна в Aurum с обложкой Solar Drift и рекомендациями](docs/images/player.png)](docs/images/player.png)

## Начало работы

| Windows 10 и 11 x64 | Как запустить |
| --- | --- |
| [Установщик · EXE](https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/Aurum-Setup-1.7.1-x64.exe) | Выберите папку установки и создайте ярлык. |
| [Portable · EXE](https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/Aurum-Portable-1.7.1-x64.exe) | Запустите один файл. При каждом открытии он распаковывается во временную папку. |
| [Папка приложения · ZIP](https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/Aurum-Folder-1.7.1-x64.zip) | Извлеките весь архив и откройте `Aurum.exe`. Это быстрый способ запуска без установки. |

Выпуск 1.7.1 без подписи издателя. [Контрольные суммы SHA-256](https://github.com/DinHoshino/Aurum/releases/download/v1.7.1/SHA256SUMS.txt) · [Что изменилось](CHANGELOG.md)

На экране входа нажмите **Попробовать демо**, чтобы послушать три коротких трека без сервера. Для своей музыки укажите адрес Navidrome, порт и данные входа. Второй сервер можно добавить кнопкой **+** рядом с источниками. Язык интерфейса — русский.

## Музыка из вашей коллекции

- **Моя волна.** Режим «Сейчас» даёт больше веса свежим лайкам и текущей сессии. «Открытия» чаще выбирают то, что вы ещё не слушали. Подбор работает локально.
- **Жанры и миксы.** Выберите жанр, чтобы перемешать все его треки. Для быстрого старта есть микс дня и подборки по настроению.
- **Тексты.** Нажмите `L`, чтобы открыть текст из Navidrome, или перетащите свой файл LRC или TXT. Нажатие на строку с таймкодом перематывает трек.
- **Звук и графика.** Настройте восемь полос EQ или выберите один из одиннадцати пресетов. Клавиша `F` открывает визуализатор, `F11` разворачивает его или текст на весь экран.

| [Подборки](docs/images/mixes.png) | [Текст во весь экран](docs/images/fullscreen-lyrics.png) |
| :---: | :---: |
| [![Карточки подборок и микс дня](docs/images/mixes.png)](docs/images/mixes.png) | [![Воксельная обложка и синхронные строки](docs/images/fullscreen-lyrics.png)](docs/images/fullscreen-lyrics.png) |
| **Импульс** | **Воксели** |
| [![Волны вокруг обложки Redline](docs/images/pulse.png)](docs/images/pulse.png) | [![Объёмная обложка Redline](docs/images/voxels.png)](docs/images/voxels.png) |

## На другом компьютере

Войдите в одну учётную запись Navidrome на двух ПК в одной локальной сети. Откройте **Устройства** и подтвердите запрос на втором компьютере. Теперь можно менять треки с ноутбука, пока музыка играет на стационарном ПК. Нажмите **Продолжить на этом ПК**, чтобы перенести воспроизведение с текущей позиции.

## Во время игры

Aurum может менять громкость музыки по звуку выбранной игры. Для **Forza Horizon 6** есть отдельный режим по скорости с профилями классов, приглушением «За стеклом» и дополнительным усилением Overdrive. Проверить его можно через **Тест-драйв** без запуска игры.

Игровая база — **30%**. Пока активен хотя бы один режим, меняйте уровень в панели **Игровой баланс → Поправка**. После выключения ползунок внизу снова доступен и остаётся на 30%.

| [Пульт и перенос музыки](docs/guide.md#два-компьютера-в-локальной-сети) | [Настройки Forza](docs/guide.md#музыка-по-скорости) |
| :---: | :---: |
| [![Управление воспроизведением на втором компьютере](docs/images/remote.png)](docs/images/remote.png) | [![Тест-драйв с Overdrive в классе S1](docs/images/overdrive.png)](docs/images/overdrive.png) |

## Сборка

Для сборки под Windows x64 использованы Node.js 26 и npm 11. Команды для PowerShell выполняются в корне проекта.

```powershell
npm.cmd ci
node node_modules/electron/install.js
npm.cmd test
npm.cmd run build
npm.cmd start
```

Команда `npm.cmd run dist` создаёт сборки Windows в папке `release/1.7.1`.

[Сборка и проверки](docs/build.md) · [Горячие клавиши](docs/guide.md#горячие-клавиши) · [Данные на ПК](docs/guide.md#что-сохраняется-на-пк) · [Материалы](ASSETS.md)
