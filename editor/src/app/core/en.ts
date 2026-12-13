// The page's texts in English, keyed by the Ukrainian text the code writes (see ./i18n.ts). A text
// with no entry here shows in Ukrainian; worker/test/page-text.test.ts fails on such a gap, on an
// entry no code uses any more, and on {places} that differ between the two languages.

export const EN: Readonly<Record<string, string>> = {
  // The head and the frame
  "На початок": "To the start",
  Назад: "Back",
  "Мова сторінки": "Page language",
  Показати: "Show",
  Усе: "Everything",
  "Показати все або лише частину гри": "Show everything or only a part of the game",
  "Показано лише те, що є в «{part}». Решту сховано, нічого не видалено.":
    "Showing only what “{part}” has. The rest is hidden, nothing is deleted.",
  "Рядків: {n}, ще {hidden} сховано фільтром «Показати»": "Rows: {n}, {hidden} more hidden by the “Show” filter",
  "Темна тема": "Dark theme",
  Світла: "Light",
  Темна: "Dark",
  "Збережено, але в грі цього ще немає: зміни чекають, поки адміністратор їх схвалить. Їх уже бачать усі, хто працює в редакторі.":
    "Saved, but not in the game yet: the changes wait until an administrator approves them. Everyone who works in the editor already sees them.",
  "Що змінено": "What changed",
  "Що змінено ({n})": "What changed ({n})",
  "Редактор вмісту": "Content editor",

  // Units
  с: "s",
  Б: "B",
  КБ: "KB",
  МБ: "MB",

  // Calls to the server
  "Немає зв’язку з сервером. Перевірте інтернет і спробуйте ще раз.":
    "No connection to the server. Check the internet and try again.",
  "Щось пішло не так. Спробуйте ще раз.": "Something went wrong. Try again.",
  "Вхід у редактор закінчився. Відкрийте редактор у новій вкладці, увійдіть і поверніться сюди: незбережене нікуди не дінеться, спробуйте ще раз.":
    "Your sign-in to the editor has ended. Open the editor in a new tab, sign in and come back here: nothing unsaved is lost, just try again.",

  // A picture field
  змінено: "changed",
  "Файлу ще немає": "No file yet",
  "Такого ID немає серед файлів гри": "The game has no file with this ID",
  "Переглянути картинку: {name}": "View the picture: {name}",
  "Переглянути картинку": "View the picture",
  Завантажую: "Loading",
  "Завантажую…": "Loading…",
  "Завантажити файл": "Upload a file",
  "ID файлу в грі": "The file's ID in the game",
  "Файл можна додати, коли рядок буде збережено.": "A file can be added once the row is saved.",
  "Можна: {types}, до 5 МБ.": "Allowed: {types}, up to 5 MB.",
  "Новий файл замінить «{id}» усюди, де гра його показує.": "A new file replaces “{id}” everywhere the game shows it.",
  "Цей тип файлу тут не підходить. Можна: {types}.": "This type of file does not fit here. Allowed: {types}.",
  "Файл завеликий. Найбільше 5 МБ.": "The file is too big. 5 MB at most.",
  "ID файлу: лише малі латинські літери, цифри та _.": "File ID: only small Latin letters, digits and _.",

  // A table's start
  "Записано {done} з {total}": "Recorded {done} of {total}",
  "Відкрийте фразу зліва або почніть з першої, яку ще не записано.":
    "Open a line on the left or start with the first one not recorded yet.",
  "Почати з першої незаписаної": "Start with the first not recorded",
  "Поки що {name}: {n}. Ваш запис замінить його.": "For now {name}: {n}. Your recording replaces it.",
  "Усі фрази мають запис. Можна переслухати будь-яку і, якщо треба, записати ще раз.":
    "Every line is recorded. You can listen to any of them and record it again if needed.",
  "Запис стане частиною гри. Перед першим записом потрібна письмова згода того, хто говорить.":
    "The recording becomes part of the game. Before the first recording, the speaker's written consent is needed.",
  "Оберіть рядок зліва": "Pick a row on the left",
  "Тут ще немає рядків": "No rows here yet",
  "Тут з’явиться рядок, щоб переглянути і змінити його.": "The row appears here, to view and change it.",
  "Додайте перший рядок, і він з’явиться в списку.": "Add the first row, and it appears in the list.",
  "Додати рядок": "Add a row",
  "До всіх таблиць гри": "To all the game's tables",
  "Завантажую таблицю…": "Loading the table…",

  // A game and the games
  "Що будемо редагувати?": "What shall we edit?",
  "Оберіть таблицю. Кожне збереження спершу йде на перевірку, а потім з’являється в грі.":
    "Pick a table. Every save goes to review first and then appears in the game.",
  "Тексти і запис голосу": "Texts and voice recording",
  "Усього записано {done} з {total}": "Recorded {done} of {total} in all",
  "До всіх ігор": "To all games",
  "Поки що тут порожньо": "Nothing here yet",
  "У цьому редакторі ще немає жодної гри.": "This editor has no games yet.",
  "Оберіть гру": "Pick a game",

  // A row
  "Рядка немає": "No such row",
  "Такого рядка немає. Можливо, його вже видалили.": "There is no such row. Maybe it was deleted already.",
  "До списку": "To the list",
  "Рядок {n} з {total}": "Row {n} of {total}",
  "Інші рядки": "Other rows",
  "Попередній рядок": "Previous row",
  "Це перший рядок": "This is the first row",
  "Наступний рядок": "Next row",
  "Це останній рядок": "This is the last row",
  "Попередній рядок (←)": "Previous row (←)",
  "Наступний рядок (→)": "Next row (→)",
  Одразу: "Autoplay",
  "Слухати одразу: запис наступної фрази звучить, щойно вона відкриється":
    "Autoplay: the next line's take plays as soon as the line opens",
  пробіл: "Space",
  Меню: "Menu",
  "Меню. Ви працюєте як {name}": "Menu. You are working as {name}",
  "Ви працюєте як {name}": "You are working as {name}",
  Тема: "Theme",
  "Новий рядок": "New row",
  "Запис можна додати, коли рядок буде збережено.": "A recording can be added once the row is saved.",
  "Текст і примітки": "Text and notes",
  "Ваші незбережені зміни на місці.": "Your unsaved changes are still here.",
  "Оновити дані": "Reload the data",
  "(порожньо)": "(empty)",
  "(не вибрано)": "(not chosen)",
  "{value} (немає у списку)": "{value} (not in the list)",
  "Лише малі латинські літери, цифри та _. Потім ID не змінити.":
    "Only small Latin letters, digits and _. The ID cannot be changed later.",
  "Відкрити посилання": "Open the link",
  Копіювати: "Copy",
  "Копіювати: {what}": "Copy: {what}",
  Скопійовано: "Copied",
  "Не вдалося скопіювати. Виділіть текст і скопіюйте вручну.": "Could not copy. Select the text and copy it by hand.",
  "текст для запису": "the text to record",
  "текст фрази": "the line's text",
  "Видалити рядок": "Delete the row",
  Збереження: "Saving",
  "Новий рядок ще не збережено": "The new row is not saved yet",
  "Є незбережені зміни": "There are unsaved changes",
  Скасувати: "Cancel",
  "Скасувати зміни": "Undo the changes",
  "Зберігаю…": "Saving…",
  Зберегти: "Save",
  "Таке ID не підійде.": "This ID will not do.",
  "Вкажіть ID.": "Give an ID.",
  "Число пишіть з крапкою, наприклад 1.5.": "Write the number with a dot, for example 1.5.",
  "Тут має бути число.": "This must be a number.",
  "Тут має бути посилання на сайт (https://...).": "This must be a link to a website (https://...).",
  "Тут має бути один рядок.": "This must be one line.",
  "Код цього рядка має символи, яких не може бути в імені файлу, тож запис для нього додати не можна.":
    "This row's ID has characters a file name cannot have, so a recording cannot be added to it.",
  "До таблиці «{name}»": "To the table “{name}”",
  "Рядок додано. Зміни чекають на перевірку.": "Row added. The changes are waiting for review.",
  "Змін немає.": "No changes.",
  "Збережено. Зміни чекають на перевірку.": "Saved. The changes are waiting for review.",
  "Збережено.": "Saved.",
  "Видалити рядок «{name}»?": "Delete the row “{name}”?",
  "Видалення теж піде на перевірку, як і будь-яка інша зміна.":
    "The deletion goes to review too, like any other change.",
  "Так, видалити": "Yes, delete",
  "Ні, залишити": "No, keep it",
  Закрити: "Close",
  "Рядок видалено. Зміни чекають на перевірку.": "Row deleted. The changes are waiting for review.",
  "Файл завантажено. Зміни чекають на перевірку.": "File uploaded. The changes are waiting for review.",
  "Запис збережено. Він чекає на перевірку.": "Recording saved. It is waiting for review.",
  "Запис збережено.": "Recording saved.",

  // The list of rows
  "Скільки фраз уже записано": "How many lines are recorded",
  "Які фрази показати": "Which lines to show",
  Пошук: "Search",
  "Пошук у таблиці": "Search the table",
  "з {total}": "of {total}",
  Очистити: "Clear",
  "Рядків: {n}": "Rows: {n}",
  "Є запис": "Recorded",
  "Немає запису": "Not recorded",
  "{name}, запису ще немає": "{name}, not recorded yet",
  "Без запису: {n}": "Not recorded: {n}",
  "Тут ще немає рядків.": "No rows here yet.",
  "Нічого не знайдено.": "Nothing found.",
  "Показати все": "Show all",
  "Оновити список": "Reload the list",
  "на перевірці": "in review",
  "Збережено, чекає схвалення": "Saved, waiting for approval",

  // How fresh the table is (shared/fresh-note.ts)
  "Дані завантажено о {time}.": "Data loaded at {time}.",
  "Дані завантажено о {time}, це {n} хв тому. Перед правками оновіть: хтось міг уже щось змінити.":
    "Data loaded at {time}, {n} min ago. Reload before you edit: someone may have changed something already.",
  "Дані завантажено о {time}, це понад {n} год тому. Перед правками оновіть: хтось міг уже щось змінити.":
    "Data loaded at {time}, over {n} h ago. Reload before you edit: someone may have changed something already.",
  "Після {time} хтось зберіг зміни. Оновіть, перш ніж правити.":
    "Someone saved changes after {time}. Reload before you edit.",
  Оновити: "Reload",
  "Оновлюю…": "Reloading…",
  Усі: "All",
  "Без запису": "Not recorded",
  Записані: "Recorded",
  "Рядки таблиці": "The table's rows",

  // The picture viewer
  "{n} з {total}": "{n} of {total}",
  "Закрити (Esc)": "Close (Esc)",
  "Не вдалося відкрити картинку.": "The picture could not be opened.",
  "Попереднє зображення": "Previous picture",
  "Попереднє зображення (←)": "Previous picture (←)",
  "Наступне зображення": "Next picture",
  "Наступне зображення (→)": "Next picture (→)",
  Масштаб: "Zoom",
  "Темне тло": "Dark background",
  Зменшити: "Zoom out",
  "Зменшити (−)": "Zoom out (−)",
  Збільшити: "Zoom in",
  "Збільшити (+)": "Zoom in (+)",
  "Вмістити (0)": "Fit (0)",
  Вмістити: "Fit",
  "Справжній розмір: одна точка картинки на одну точку екрана":
    "Actual size: one pixel of the picture to one pixel of the screen",

  // Recording
  "(текст порожній)": "(the text is empty)",
  "Вмикаю мікрофон… Якщо браузер спитає дозволу, дозвольте.":
    "Turning the microphone on… If the browser asks for permission, allow it.",
  "Рівень звуку з мікрофона": "Sound level from the microphone",
  "Обробляю запис…": "Processing the recording…",
  "Новий запис, ще не збережено": "New recording, not saved yet",
  "Хвиля запису, {length}. Натисніть або ведіть по ній пальцем, щоб слухати з потрібного місця.":
    "Waveform of the recording, {length}. Press it, or slide a finger along it, to listen from that point.",
  "Запис хрипить від перевантаження. Відсуньтеся трохи від мікрофона і запишіть ще раз.":
    "The recording crackles from overload. Move a little away from the microphone and record again.",
  "Запис дуже тихий. Говоріть ближче до мікрофона, інакше разом із голосом стане гучнішим шум.":
    "The recording is very quiet. Speak closer to the microphone, or the noise gets louder along with the voice.",
  "Тишу на початку і в кінці обрізано ({length}), гучність вирівняно.":
    "The silence at the start and end is trimmed ({length}), the loudness evened out.",
  "Гучність вирівняно.": "The loudness is evened out.",
  "Цей браузер не може показати запис, але файл у грі є.":
    "This browser cannot show the recording, but the file is in the game.",
  "Завантажую запис…": "Loading the recording…",
  "Запису ще немає. Натисніть «Записати» і прочитайте текст вище.":
    "No recording yet. Press “Record” and read the text above.",
  Зупинити: "Stop",
  "Найдовше {n} с.": "{n} s at most.",
  "Вмикаю мікрофон…": "Turning the microphone on…",
  "Обробляю…": "Processing…",
  Пауза: "Pause",
  Слухати: "Listen",
  "Зберегти запис": "Save the recording",
  "Записати ще раз": "Record again",
  Записати: "Record",
  "Завантажити інший файл": "Upload another file",
  "Прибрати новий запис": "Remove the new recording",
  "Цей браузер не записує звук. Завантажте готовий файл або відкрийте сторінку в Chrome, Safari чи Firefox.":
    "This browser does not record sound. Upload a ready file or open the page in Chrome, Safari or Firefox.",
  "Наступна незаписана фраза": "Next line not recorded",
  "Зараз у грі звучить {name}. Запишіть фразу своїм голосом, і ваш запис замінить його.":
    "The game plays the {name} now. Record the line in your voice, and your recording replaces it.",
  "Усі фрази цієї таблиці мають запис": "Every line of this table is recorded",
  "Запис стане частиною гри. Перед першим записом потрібна письмова згода того, хто говорить (або його батьків).":
    "The recording becomes part of the game. Before the first recording, the written consent of the speaker (or their parents) is needed.",
  "Запис перервався. Спробуйте ще раз.": "The recording broke off. Try again.",
  "Майже нічого не чути. Перевірте, що мікрофон увімкнено і не вимкнено звук.":
    "Almost nothing can be heard. Check that the microphone is on and the sound is not muted.",
  "Запис зупинено: найдовше {n} с.": "Recording stopped: {n} s at most.",
  "Нічого не чути. Перевірте мікрофон і запишіть ще раз.":
    "Nothing can be heard. Check the microphone and record again.",
  "У цьому файлі лише тиша.": "This file has only silence.",
  "Запис задовгий: {length}. Найдовше {n} с.": "The recording is too long: {length}. {n} s at most.",
  "Не вдалося обробити запис. Спробуйте ще раз.": "The recording could not be processed. Try again.",
  "Не вдалося прочитати цей файл. Спробуйте WAV, MP3 або M4A.": "This file could not be read. Try WAV, MP3 or M4A.",
  "Файл завеликий: найбільше 100 МБ.": "The file is too big: 100 MB at most.",
  "Цей браузер не може відтворити запис.": "This browser cannot play the recording.",
  "Браузер не дав доступу до мікрофона. Дозвольте мікрофон для цього сайту (значок біля адреси) і спробуйте ще раз.":
    "The browser gave no access to the microphone. Allow the microphone for this site (the icon by the address) and try again.",
  "Мікрофон не знайдено. Під’єднайте його або завантажте готовий файл.":
    "No microphone found. Connect one or upload a ready file.",
  "Мікрофон зараз зайнятий іншою програмою. Закрийте її і спробуйте ще раз.":
    "Another program is using the microphone. Close it and try again.",
  "Не вдалося увімкнути мікрофон. Спробуйте ще раз або завантажте готовий файл.":
    "The microphone could not be turned on. Try again or upload a ready file.",

  // Problems and the person
  "Потрібно увійти знову": "Sign in again",
  "Не вдалося відкрити": "Could not open",
  "Увійти в новій вкладці": "Sign in in a new tab",
  "Спробувати ще раз": "Try again",
  "Ви працюєте як": "You are working as",
  "«{name}»": "“{name}”",
  "Це ім’я видно в історії змін.": "This name shows in the history of changes.",
  Вийти: "Sign out",
  "Вийти з редактора?": "Sign out of the editor?",
  "Вхід за поштою на цьому пристрої завершиться. Щоб повернутися, відкрийте редактор і введіть пошту ще раз.":
    "The email sign-in on this device will end. To come back, open the editor and enter your email again.",
  "Незбережені зміни і записи пропадуть. Вхід за поштою на цьому пристрої завершиться.":
    "Unsaved changes and takes will be lost. The email sign-in on this device will end.",
  "Так, вийти": "Yes, sign out",
  Ні: "No",

  // Save all
  "Зберегти все": "Save all",
  "Незбережені зміни і записи: {n}. Зберегти все одразу.": "Unsaved changes and takes: {n}. Save them all at once.",
  "Зберігаю {n} з {total}…": "Saving {n} of {total}…",
  "Збережено {n} з {total}. Не вдалося: {failed}.": "Saved {n} of {total}. Failed: {failed}.",
  "Збережено {n} з {total}.": "Saved {n} of {total}.",
  "Скільки вже збережено": "How much is saved",
  Збережено: "Saved",
  "Не вдалося": "Failed",
  Чекає: "Waiting",
  Запис: "Take",
  Текст: "Text",
  Відкрити: "Open",
  "Те, що не вдалося, лишилося незбереженим на цій сторінці.": "What failed is still unsaved on this page.",
  "Збережено все: {n}. Зміни чекають на перевірку.": "Saved everything: {n}. The changes are waiting for review.",

  // Earlier versions of a row and of a take
  Раніше: "Earlier",
  Зараз: "Now",
  "Попередні версії": "Earlier versions",
  "повернути текст, яким він був": "bring back the text as it was",
  "Версії рядка": "Versions of the row",
  "Попередніх версій ще немає: цей рядок у редакторі не змінювали.":
    "No earlier versions yet: this row was not changed in the editor.",
  "Спершу збережіть або скасуйте незбережені зміни: версія повертається замість збереженого тексту.":
    "First save or cancel the unsaved changes: a version comes back in place of the saved text.",
  "Повернути цю версію": "Bring back this version",
  "Повертаю…": "Bringing back…",
  "Повернути цю версію рядка?": "Bring back this version of the row?",
  "Рядок стане таким, яким був {when}. Теперішній текст залишиться в історії, його теж можна буде повернути.":
    "The row becomes what it was on {when}. The current text stays in the history and can be brought back too.",
  "Рядок стане таким, яким був раніше. Теперішній текст залишиться в історії, його теж можна буде повернути.":
    "The row becomes what it was earlier. The current text stays in the history and can be brought back too.",
  "Так, повернути": "Yes, bring it back",
  "Версію повернуто. Зміни чекають на перевірку.": "The version is back. The changes are waiting for review.",
  "Рядок уже такий.": "The row is already like this.",
  "Старіші версії тут не показано.": "Older versions are not shown here.",
  "Читаю історію…": "Reading the history…",
  "Попередні версії запису": "Earlier versions of the take",
  "послухати й повернути": "listen and bring back",
  "Версії запису": "Versions of the take",
  "Зараз у грі": "Now in the game",
  "Попередніх версій ще немає.": "No earlier versions yet.",
  "Спершу збережіть або приберіть новий запис: версія повертається замість збереженого.":
    "First save or remove the new take: a version comes back in place of the saved one.",
  "Повернути: {name}": "Bring back: {name}",
  "Повернути: без запису": "Bring back: no take",
  "Повернути цю версію запису?": "Bring back this version of the take?",
  "У цієї фрази знову не буде запису. Теперішній запис залишиться в історії, його можна буде повернути.":
    "This line will have no take again. The current take stays in the history and can be brought back.",
  "У грі знову звучатиме {name}. Теперішній запис залишиться в історії, його можна буде повернути.":
    "The game will play {name} again. The current take stays in the history and can be brought back.",
  "У грі звучатиме ця версія. Теперішній запис залишиться в історії, його можна буде повернути.":
    "The game will play this version. The current take stays in the history and can be brought back.",
  "Запис повернуто. Зміни чекають на перевірку.": "The take is back. The changes are waiting for review.",
  "Ця версія вже звучить у грі.": "This version already plays in the game.",

  // The changes that wait for approval (pages/changes-page.ts)
  "Зміни, що чекають на схвалення": "Changes waiting for approval",
  "Тут усе, що збережено в редакторі, але чого ще немає в грі. Адміністратор переглядає ці зміни і схвалює їх: лише тоді вони з’являються в грі.":
    "Everything saved in the editor that the game does not have yet. An administrator looks through these changes and approves them: only then do they appear in the game.",
  "Читаю зміни…": "Reading the changes…",
  "Відкрити на GitHub": "Open on GitHub",
  "Для адміністраторів: потрібен доступ до репозиторію гри на GitHub.":
    "For administrators: it needs access to the game's repository on GitHub.",
  "Усе вже в грі": "Everything is in the game already",
  "Зараз жодна зміна не чекає на схвалення: у грі є все, що збережено в редакторі.":
    "No change is waiting for approval now: the game has everything saved in the editor.",
  "До таблиць гри": "To the game's tables",
  "Змін дуже багато, тож тут показано не всі.": "There are very many changes, so not all of them are shown here.",
  "Інші змінені файли": "Other changed files",
  "новий рядок": "new row",
  видалено: "deleted",
  "У грі зараз": "In the game now",
  "Після схвалення": "After approval",
  Було: "Before",
  Стало: "After",
  "Запис людини": "A person's take",
  "Тимчасовий запис": "Stand-in take",
  "Повернути як у грі": "Put back as in the game",
  "Прибрати новий рядок": "Remove the new row",
  "Повернути рядок": "Bring the row back",
  "Прибираю…": "Removing…",
  "Повернути рядок «{name}» як у грі?": "Put the row “{name}” back as in the game?",
  "Рядок стане таким, як у грі зараз, і зникне з цього списку. Це збережеться як нова зміна: теперішній текст залишиться в «Попередніх версіях» рядка, його можна буде повернути.":
    "The row becomes what the game has now and leaves this list. This is saved as a new change: the current text stays in the row's “Earlier versions” and can be brought back.",
  "Прибрати новий рядок «{name}»?": "Remove the new row “{name}”?",
  "Рядок зникне з редактора і в гру не потрапить. Якщо він знадобиться, його доведеться додати заново.":
    "The row leaves the editor and never reaches the game. If it is needed after all, it has to be added again.",
  "Так, прибрати": "Yes, remove it",
  "Повернути рядок «{name}»?": "Bring the row “{name}” back?",
  "Рядок знову буде в редакторі, такий самий, як у грі. Це збережеться як нова зміна: якщо треба, рядок можна видалити ще раз.":
    "The row is in the editor again, the same as in the game. This is saved as a new change: the row can be deleted again if needed.",
  "Рядок знову такий, як у грі.": "The row is as in the game again.",
  "Новий рядок прибрано.": "The new row is removed.",
  "Рядок повернуто.": "The row is back.",
  Публікація: "Publishing",
  "Гра готова прийняти всі зміни з цього списку.": "The game is ready to take every change in this list.",
  "Опублікувати в гру": "Publish into the game",
  "Публікую…": "Publishing…",
  "Перевірки гри ще йдуть або не пройшли. Оновіть за кілька хвилин.":
    "The game's checks are still running or have failed. Reload in a few minutes.",
  "Ці зміни не сходяться з грою. Потрібен розробник.":
    "These changes do not fit the game as it is now. A developer is needed.",
  "Опублікувати зміни в гру?": "Publish the changes into the game?",
  "Усі зміни з цього списку потраплять у гру, яка вже є в людей на телефонах. Забрати їх назад звідси не вийде.":
    "Every change in this list goes into the game that people already have on their phones. They cannot be taken back from here.",
  "Так, опублікувати": "Yes, publish",
  "Опубліковано. Гра отримає зміни за кілька хвилин.": "Published. The game gets the changes in a few minutes.",

  // The check of the stand-in takes (a TTS voice)
  "Чи правильно каже {name}?": "Is the {name} right?",
  Правильно: "Right",
  Неправильно: "Wrong",
  "Ще не перевірено": "Not checked yet",
  "Перероблено, послухайте ще раз": "Made again, listen once more",
  "Що зроблено:": "What was done:",
  "Правильно, далі (1)": "Right, next (1)",
  "Неправильно (2)": "Wrong (2)",
  "Зняти позначку": "Clear the mark",
  "Що не так?": "What is wrong?",
  "Наприклад: наголос тризУб, а не трИзуб; каже «Замри» замість «Завмри»; занадто швидко":
    "For example: the stress on the wrong syllable; a word said in Russian; too fast",
  "Наголос позначайте великою літерою. Ctrl+Enter зберігає й веде далі.":
    "Mark the stress with a capital letter. Ctrl+Enter saves and goes on.",
  "Як треба: ваш зразок": "How it should sound: your sample",
  "Слухати ваш зразок": "Listen to your sample",
  "Прибрати зразок": "Remove the sample",
  "Записати, як треба": "Record how it should sound",
  "Необов’язково. Ваш зразок не піде в гру: з нього зроблять новий запис тим самим голосом, але з вашими наголосами й інтонацією.":
    "Optional. Your sample never goes into the game: from it a new take is made in the same voice, with your stress and intonation.",
  "Зберегти й далі": "Save and go on",
  "Може, раніше було правильно?": "Was it right before?",
  "Запис задовгий: найдовше {n} с.": "The take is too long: {n} s at most.",
  "Усі фрази з таким голосом перевірено.": "Every line in this voice is checked.",
  "{name}: перевірено {done} з {total}, залишилось {left}.": "{name}: {done} of {total} checked, {left} left.",
  "Перевіряти далі": "Go on checking",
  "Перевірено {done} з {total}": "Checked {done} of {total}",
  "Перевірено {done} з {total}, залишилось {left}": "Checked {done} of {total}, {left} left",
  "неправильних: {n}": "wrong: {n}",
  "Які фрази показати за перевіркою": "Which lines to show by their check",
  "Перевірено: правильно": "Checked: right",
  "Перевірено: неправильно": "Checked: wrong",
  "Усі фрази": "All lines",
  "Не перевірені ({n})": "Not checked ({n})",
  "Неправильні ({n})": "Wrong ({n})",
  "Перероблені, послухати ще раз ({n})": "Made again, to hear once more ({n})",
  "Правильні ({n})": "Right ({n})",

  // The check as cards (pages/check-cards.ts)
  "Перевіряти картками": "Check as cards",
  "Тут нема чого перевіряти": "Nothing to check here",
  "Ця таблиця не має перевірки записів.": "This table has no check of its takes.",
  "Залишилось {n}": "{n} left",
  "Скільки фраз уже перевірено": "How many lines are checked",
  "Правильно: {n}": "Right: {n}",
  "Неправильно: {n}": "Wrong: {n}",
  "Цього разу: {n}": "This time: {n}",
  "Фраза {n} з {total}": "Line {n} of {total}",
  "Ви писали:": "You wrote:",
  "Відкрити фразу": "Open the line",
  Позначки: "Marks",
  Повернути: "Bring back",
  "Повернути останню картку (Backspace)": "Bring back the last card (Backspace)",
  "Неправильно (← або 2)": "Wrong (← or 2)",
  "Правильно (→ або 1)": "Right (→ or 1)",
  "Тягніть картку: вправо правильно, вліво ні.": "Swipe the card: right if it is right, left if not.",
  "Усе перевірено!": "All checked!",
  "Жодна фраза не чекає на перевірку.": "No line waits for a check.",
  "Зараз жодна фраза цієї таблиці не звучить як {name}.": "No line of this table plays the {name} now.",
  "Повернути останню картку": "Bring back the last card",
  "{name}: неправильно": "{name}: wrong",
  "Повернутися до картки без позначки": "Go back to the card without a mark",
  "Браузер не дав запису заграти самому: натисніть «Слухати».":
    "The browser kept the take from playing by itself: press Listen.",
  // Marks kept on the device and sent together (core/reviews.ts)
  "Не надіслано позначок: {n}": "Marks not sent: {n}",
  "Вони збережені на цьому пристрої. Кожні {n} надсилаються самі.":
    "They are kept on this device. Every {n} go by themselves.",
  Надіслати: "Send",
  "Надсилаю…": "Sending…",
  "Позначки не надіслано, вони чекають на цьому пристрої. {message}":
    "The marks were not sent; they wait on this device. {message}",
  "Не прийнято позначок: {n} ({keys}). {message}": "Marks not taken: {n} ({keys}). {message}",
  "Позначки перевірки: {n}": "Check marks: {n}",
  Перевірка: "Check",
};
