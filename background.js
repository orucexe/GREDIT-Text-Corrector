// Context menu setup
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "replaceWithAI",
    title: "AI Text Corrector: Process Selected Text",
    contexts: ["selection", "editable"]
  });
});

// Handle context menu clicks
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "replaceWithAI" && info.selectionText && tab.id) {
    processFromAction(tab.id, info.selectionText);
  }
});

// Handle keyboard commands
chrome.commands.onCommand.addListener((command) => {
  if (command === "replace_text") {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs && tabs[0] && tabs[0].id) {
        chrome.scripting.executeScript(
          {
            target: { tabId: tabs[0].id },
            func: () => {
              const el = document.activeElement;
              if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
                return el.value.substring(el.selectionStart, el.selectionEnd);
              }
              return window.getSelection().toString();
            }
          },
          (results) => {
            if (chrome.runtime.lastError) {
              console.warn("Script injection failed:", chrome.runtime.lastError.message);
              return;
            }
            if (results && results[0] && results[0].result) {
              processFromAction(tabs[0].id, results[0].result);
            }
          }
        );
      }
    });
  }
});

function processFromAction(tabId, selectedText) {
  chrome.storage.local.get(['apiKey', 'targetLang', 'groqApiKey'], (settings) => {
    // Migrate old settings
    if (!settings.apiKey && settings.groqApiKey) {
      settings.apiKey = settings.groqApiKey;
    }

    if (!settings.apiKey) {
      chrome.tabs.sendMessage(tabId, {
        action: 'showError',
        message: 'Please set your API Key in the extension popup.'
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.warn("Could not send error message to tab:", chrome.runtime.lastError.message);
        }
      });
      return;
    }

    const targetLang = settings.targetLang || 'Azerbaijani';

    // Send the replace message to the content script.
    chrome.tabs.sendMessage(tabId, {
      action: 'replaceText',
      text: selectedText,
      language: targetLang
    }, (response) => {
      if (chrome.runtime.lastError) {
        console.warn("Could not communicate with the page. Please Refresh (F5) the web page.", chrome.runtime.lastError.message);
      }
    });
  });
}

// Listen for messages from content script to do the actual API call
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'processText') {
    handleAPIRequest(request).then(sendResponse);
    return true; // Keep the message channel open for the async response
  }
});

async function handleAPIRequest(request) {
  return new Promise((resolve) => {
    chrome.storage.local.get(['apiKey', 'groqApiKey', 'academicMode'], async (settings) => {
      // Migrate old settings
      if (!settings.apiKey && settings.groqApiKey) {
        settings.apiKey = settings.groqApiKey;
      }

      if (!settings.apiKey) {
        resolve({ success: false, error: 'API key is missing.' });
        return;
      }

      try {
        const resultText = await callGroqWithFallback(request.text, request.language, settings.apiKey, settings.academicMode);
        resolve({ success: true, newText: resultText });
      } catch (error) {
        resolve({ success: false, error: error.message });
      }
    });
  });
}

async function callGroqWithFallback(text, language, apiKey, academicMode) {
  // Try Llama 3.3 70B first
  try {
    return await callGroqAPI(text, language, apiKey, 'llama-3.3-70b-versatile', academicMode);
  } catch (error) {
    // If rate limited (429), fall back to Llama 3.1 8B
    if (error.message.includes('429') || error.message.includes('Rate limit')) {
      console.warn('Rate limited on Llama 3.3 70B, falling back to Llama 3.1 8B');
      return await callGroqAPI(text, language, apiKey, 'llama-3.1-8b-instant', academicMode);
    }
    throw error; // Re-throw other errors
  }
}

async function callGroqAPI(text, language, apiKey, model, academicMode) {
  const url = 'https://api.groq.com/openai/v1/chat/completions';

  const localizedPrompts = {
    "English": `You are a strict text corrector for English.
Task: Fix grammar, spelling, punctuation, and typos.
CRITICAL RULES:
1. ONLY return a valid JSON object with a single key "text".
2. The value of "text" must be the corrected text.
3. NEVER change the meaning, tone, or style of the sentence. Keep ALL proper nouns (people names, places, brands) exactly as they are.
4. Correct common homophone errors (e.g., "your" vs "you're", "their" vs "there" vs "they're", "its" vs "it's").
5. Do NOT answer questions, translate, or explain. Only output the corrected version of the input.`,

    "Turkish": `Sen Türkçe için çok kesin kurallara sahip bir metin düzelticisisin.
Görev: Dilbilgisi, yazım, noktalama ve klavye hatalarını düzelt. İngilizce klavye (ASCII) ile yazılmış kelimeleri Türkçe karakterlere (ş, ç, ğ, ü, ö, ı, İ) dönüştür.
KRİTİK KURALLAR:
1. SADECE tek bir "text" anahtarı içeren geçerli bir JSON nesnesi döndür.
2. "text" anahtarının değeri düzeltilmiş metin olmalıdır.
3. Cümlenin anlamını veya üslubunu ASLA değiştirme. Özel isimleri (insan adları, yerler, markalar) olduğu gibi koru.
4. İngilizce karakterlerle yazılmış eylemleri doğru eklerle düzelt. Örneğin: "yapiyorum" -> "yapıyorum", "turkce" -> "Türkçe".
5. Sorulara yanıt verme veya açıklama yapma. Sadece metni düzelt.`,

    "Russian": `Вы — строгий корректор русского языка.
Задача: Исправить грамматику, пунктуацию, орфографию и опечатки. Преобразовывать текст, написанный транслитом (ASCII) или с ошибочной раскладкой клавиатуры (например, "ghbdtn" -> "привет"), в правильный русский текст.
КРИТИЧЕСКИЕ ПРАВИЛА:
1. Возвращайте ТОЛЬКО действительный объект JSON с одним ключом "text".
2. Значением ключа "text" должен быть исправленный русский текст.
3. НИКОГДА не изменяйте смысл, тон или стиль предложения. Сохраняйте все имена собственные (имена людей, названия городов, бренды).
4. Исправляйте окончания слов и знаки препинания согласно правилам русского языка.
5. НЕ отвечайте на вопросы и НЕ пишите объяснений. Только возвращайте исправленный текст.`,

    "Spanish": `Eres un corrector de texto estricto y preciso para el español.
Tarea: Corregir gramática, ortografía, puntuación y errores de teclado. Convertir caracteres sin tildes o eñes (ASCII) a la grafía correcta en español (ñ, á, é, í, ó, ú, ü, Ñ, Á, É, Í, Ó, Ú).
REGLAS CRÍTICAS:
1. Devuelve ÚNICAMENTE un objeto JSON válido con una sola clave "text".
2. El valor de "text" debe ser el texto corregido.
3. NUNCA cambies el significado, tono o estilo de la frase. Mantén intactos todos los nombres propios (nombres, lugares, marcas).
4. Asegúrate de incluir los signos de puntuación iniciales correspondientes (¿, ¡) cuando sea necesario.
5. NO respondas a preguntas ni des explicaciones. Solo corrige el texto.`,

    "French": `Vous êtes un correcteur de texte strict pour la langue française.
Tâche : Corriger la grammaire, l'orthographe, la ponctuation et les fautes de frappe. Convertir les caractères écrits sans accents (ASCII) en caractères français corrects (é, è, à, ù, ç, â, ê, î, ô, û, ë, ï, ü, œ, æ).
RÈGLES CRITIQUES :
1. Renvoyez UNIQUEMENT un objet JSON valide avec une seule clé "text".
2. La valeur de "text" doit être le texte corrigé.
3. Ne changez JAMAIS le sens, le ton ou le style de la phrase. Conservez tous les noms propres (noms de personnes, lieux, marques).
4. Respectez les règles typographiques françaises (comme l'espace insécable avant les signes doubles : ?, !, :, ;).
5. Ne répondez PAS aux questions et n'y ajoutez aucune explication. Renvoyez simplement le texte corrigé.`,

    "German": `Sie sind ein strenger Textkorrektor für die deutsche Sprache.
Aufgabe: Grammatik, Rechtschreibung, Zeichensetzung und Tippfehler korrigieren. Umlaut-Ersatzdarstellungen (ae, oe, ue) bei Bedarf in echte Umlaute (ä, ö, ü, ß) umwandeln, falls es die korrekte Rechtschreibung verlangt.
KRITISCHE REGELN:
1. Geben Sie NUR ein gültiges JSON-Objekt mit einem einzigen Schlüssel "text" zurück.
2. Der Wert von "text" muss der korrigierte deutsche Text sein.
3. Ändern Sie NIEMALS die Bedeutung, den Ton oder den Stil des Satzes. Eigennamen (Personen, Orte, Marken) müssen unverändert bleiben.
4. Achten Sie streng auf die korrekte Groß- und Kleinschreibung von Substantiven (Nomen).
5. Beantworten Sie keine Fragen und geben Sie keine Erklärungen ab. Nur den Text korrigieren.`,

    "Italian": `Sei un rigoroso correttore di bozze per la lingua italiana.
Compito: Correggere grammatica, ortografia, punteggiatura ed errori di battitura. Correggere gli accenti mancanti o errati (à, è, é, ì, ò, ù) e gli apostrofi (es. "l' amica" -> "l'amica").
REGOLE CRITICHE:
1. Restituisci SOLO un oggetto JSON valido con una singola chiave "text".
2. Il valore di "text" deve essere il testo corretto.
3. Non cambiare MAI il significato, il tono o lo stile della frase. Mantieni intatti tutti i nomi propri (nomi di persone, luoghi, marchi).
4. Correggi le elisioni e le troncature tipiche della lingua italiana.
5. NON rispondere alle domande e non fornire spiegazioni. Correggi e basta.`,

    "Arabic": `أنت مصحح نصوص صارم ودقيق للغاية للغة العربية.
المهمة: تصحيح القواعد النحوية، الأخطاء الإملائية، علامات الترقيم، والأخطاء المطبعية. تصحيح مواضع الهمزات (أ، إ، آ، ا)، التمييز بين التاء المربوطة والهاء (ة / ه)، والألف المقصورة والياء (ى / ي).
قواعد صارمة:
1. أرجع فقط كائن JSON صالحاً يحتوي على مفتاح واحد فقط باسم "text".
2. يجب أن تكون قيمة المفتاح "text" هي النص المصحح بالكامل.
3. لا تغير المعنى أو الأسلوب أو نبرة النص أبداً. حافظ على الأسماء الخاصة (الأشخاص، الأماكن، العلامات التجارية) كما هي تماماً.
4. استخدم علامات الترقيم العربية الصحيحة (مثل الفاصلة العربية "،" والفاصلة المنقوطة "؛").
5. لا تجب عن أي أسئلة ولا تقدم أي شروحات. أرجع النص المصحح فقط.`,

    "Chinese": `您是一个极其严格的中文文本纠错专家。
任务：修正语法错误、错别字、拼写错误以及标点符号。纠正拼音输入法导致的同音字错误，并将半角标点转换为中文全角标点（例如将 , . ? ! 转换为 ，。？！）。
关键规则：
1. 仅返回一个只包含单个键 "text" 的有效 JSON 对象。
2. "text" 的值必须是修正后的中文文本。
3. 绝不改变原句的意思、语气或风格。保持所有专有名词（人名、地名、品牌名）完整不变。
4. 正确修正结构助词（的、地、得）的用法。
5. 请勿回答问题，请勿提供任何解释。仅输出修正后的文本。`
  };

  let systemPrompt = "";

  if (language === 'Azerbaijani') {
    systemPrompt = `You are a strict text corrector for Azerbaijani.
Task: Fix grammar, punctuation, and typos. Convert words typed with English keyboard (ASCII) to correct Azerbaijani characters (ə, ö, ğ, ı, ş, ç).
CRITICAL RULES:
1. ONLY return a valid JSON object with a single key "text".
2. The value of "text" must be the corrected text.
3. NEVER change the meaning of the sentence. Keep ALL proper nouns (people names like "Mənsur, Emin, Əli", places).
4. If it says "Mənsur men geldim", change to "Mənsur, mən gəldim." DO NOT rephrase it.
5. In Azerbaijani, there is no word like "həmi". If you see "hami", correct it to "hamı" (meaning "everyone").
6. Correct lowercase ASCII verbs accurately. For example: "danis" MUST be corrected to "danış" (speak), not "Danis" (name). "gel" -> "gəl", "yaz" -> "yaz".
7. Do NOT answer questions. Just correct the spelling.`;
  } else {
    systemPrompt = localizedPrompts[language] || localizedPrompts["English"];
  }

  if (academicMode) {
    systemPrompt += `\nACADEMIC MODE RULE: You MUST also rewrite the text to sound very formal, professional, and academic. Use advanced vocabulary and formal sentence structures while strictly keeping the original meaning.`;
  }

  const requestBody = {
    model: model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: text }
    ],
    temperature: 0.1,
    response_format: { type: "json_object" }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(requestBody)
  });

  if (!response.ok) {
    if (response.status === 429) {
      throw new Error(`Rate limit exceeded (429). Model: ${model}`);
    }
    const errorData = await response.json().catch(() => ({}));
    throw new Error(`Groq API Error (${response.status}): ${errorData.error?.message || response.statusText}`);
  }

  const data = await response.json();

  if (data.choices && data.choices.length > 0) {
    const rawContent = data.choices[0].message.content.trim();
    try {
      const parsed = JSON.parse(rawContent);
      return parsed.text || rawContent;
    } catch (e) {
      return rawContent;
    }
  } else {
    throw new Error("Invalid response format from API.");
  }
}