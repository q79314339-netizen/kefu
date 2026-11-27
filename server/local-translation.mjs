import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { detectKnownLanguage, detectionText, canonicalDetectedLanguage } from './translation.mjs';

const MAX_PENDING = 8;
const TIMEOUT_MS = 45000;
const LOCAL_CODES = Object.freeze({ en: 'en', 'zh-CN': 'zh', fr: 'fr', nl: 'nl' });

// The local worker receives requests over a private pipe.
const workerSource = String.raw`
import json
import re
import sys
from functools import lru_cache
from pathlib import Path

root = Path(sys.argv[1])
sys.path.insert(0, str(root / "vendor"))

from langid.langid import LanguageIdentifier, model as language_model

identifier = LanguageIdentifier.from_modelstring(language_model, norm_probs=True)
targets = {"en": "en", "zh-CN": "zh", "fr": "fr", "nl": "nl"}
supported = {"en", "zh", "fr", "de", "es", "pt", "it", "nl", "ar", "ja", "ko", "ru", "tr", "pl", "uk", "vi", "th", "id", "ms", "hi", "he", "sv", "da", "fi", "el", "cs", "ro", "hu"}

def detect_source(text):
    sample = re.sub(r"(?:https?://|www\.)[^\s]+|\S+@\S+\.\S+", " ", text)[:1500].strip()
    if not sample or sum(character.isalpha() for character in sample) < 4:
        return None
    language, confidence = identifier.classify(sample)
    # Try ASCII apostrophes when the original spelling is uncertain. Some
    # languages score higher with the original punctuation.
    if confidence < 0.90:
        normalized = re.sub(r"[\u2018\u2019\u201B\u02BC\uFF07]", "'", sample)
        if normalized != sample:
            language, confidence = identifier.classify(normalized)
    if language in supported and confidence >= 0.90:
        if language == "zh":
            return "zh-TW" if re.search(r"[謝請問價這個們體說歡為]", sample) else "zh-CN"
        return language
    return None

def pair_exists(source, target):
    directory = root / f"{source}_{target}"
    return (directory / "sentencepiece.model").is_file() and (directory / "model" / "model.bin").is_file()

def native_source(source):
    return "zh" if source in ("zh-CN", "zh-TW") else source

def route(source, target):
    if source == target:
        return []
    if pair_exists(source, target):
        return [(source, target)]
    if source != "en" and target != "en" and pair_exists(source, "en") and pair_exists("en", target):
        return [(source, "en"), ("en", target)]
    return None

@lru_cache(maxsize=2)
def load_pair(pair):
    import ctranslate2
    import sentencepiece
    directory = root / pair
    tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(directory / "sentencepiece.model"))
    engine = ctranslate2.Translator(str(directory / "model"), device="cpu", compute_type="auto", intra_threads=2)
    return tokenizer, engine

def translate(text, source, target):
    if source == target:
        return text
    tokenizer, engine = load_pair(f"{source}_{target}")
    pieces = re.split(r"(\r\n|\n|\r)", text)
    tasks = []
    for index in range(0, len(pieces), 2):
        line = pieces[index]
        if not any(character.isalpha() for character in line) or re.fullmatch(r"\s*https?://\S+\s*", line):
            continue
        # The installed packs are sentence models. Feeding several sentences as
        # one item can silently omit later sentences, especially through a pivot.
        sentences = [part for part in re.split(r"(?<=[.!?])\s+|(?<=[。！？])\s*", line) if part.strip()]
        for sentence in sentences:
            tokens = tokenizer.encode(sentence, out_type=str)
            chunks = [tokens[offset : offset + 180] for offset in range(0, len(tokens), 180)]
            tasks.extend((index, chunk) for chunk in chunks)
    if not tasks:
        return text
    output = engine.translate_batch(
        [tokens for _, tokens in tasks],
        beam_size=3,
        replace_unknowns=True,
        max_batch_size=480,
        batch_type="tokens",
        max_decoding_length=420,
        length_penalty=0.2,
    )
    lines = {}
    for (index, _), batch in zip(tasks, output):
        decoded = tokenizer.decode(batch.hypotheses[0]).replace("\u2581", " ").strip()
        if not decoded:
            raise ValueError("Missing decoded text")
        lines.setdefault(index, []).append(decoded)
    for index, chunks in lines.items():
        pieces[index] = ("" if target == "zh" else " ").join(chunks)
    return "".join(pieces)

for line in sys.stdin:
    request_id = None
    try:
        request = json.loads(line)
        request_id = request["id"]
        text = request["text"]
        source_code = request.get("sourceLanguage") or detect_source(text)
        if request["action"] == "detect":
            reply = {"id": request_id, "value": source_code}
        else:
            target_code = request.get("targetLanguage")
            target = targets.get(target_code)
            source = native_source(source_code)
            path = route(source, target) if source and target else None
            # These packs are not a script-conversion engine.
            if source_code == "zh-TW" and target_code == "zh-CN":
                path = None
            if request["action"] == "supports":
                reply = {"id": request_id, "value": path is not None}
            elif path is not None:
                output = text
                for source, target in path:
                    output = translate(output, source, target)
                reply = {"id": request_id, "value": output}
            else:
                reply = {"id": request_id, "error": True}
    except Exception:
        reply = {"id": request_id, "error": True}
    print(json.dumps(reply), flush=True)
`;

function unavailable() {
  return Object.assign(new Error('本机翻译服务暂时不可用'), { code: 'TRANSLATION_LOCAL_UNAVAILABLE', status: 503 });
}

function cancelled() {
  return Object.assign(new Error('翻译请求已取消'), { code: 'TRANSLATION_CANCELLED', status: 409 });
}

function findPython(directory) {
  const specified = process.env.LOCAL_TRANSLATION_PYTHON;
  if (specified) return existsSync(specified) ? specified : null;
  const executable = process.platform === 'win32' ? 'python.exe' : 'python3';
  const bundled = join(homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'python', executable);
  const portable = join(directory, 'runtime', executable);
  return [portable, bundled].find(existsSync) ?? null;
}

export function createLocalTranslator({ dataDir } = {}) {
  if (!dataDir) return null;
  const directory = join(dataDir, 'translation-models');
  const python = findPython(directory);
  if (!python || !existsSync(join(directory, 'vendor', 'langid', '__init__.py'))) return null;
  const pairExists = (source, target) => ['sentencepiece.model', 'model/model.bin'].every(file => existsSync(join(directory, `${source}_${target}`, file)));
  const translationReady = existsSync(join(directory, 'vendor', 'ctranslate2', '__init__.py'));
  const languages = () => {
    if (closed || !translationReady) return [];
    const codes = Object.entries(LOCAL_CODES).filter(([code, native]) => code !== 'en' && pairExists('en', native) && pairExists(native, 'en')).map(([code]) => code);
    return codes.length ? ['en', ...codes] : [];
  };

  let active = null;
  let closed = false;
  let nextId = 0;

  function retire(state) {
    if (state.retired) return;
    state.retired = true;
    if (active === state) active = null;
    state.lines.close();
    for (const request of state.requests.values()) request.finish(null, unavailable());
    state.requests.clear();
    state.process.kill();
  }

  function start() {
    const process = spawn(python, ['-I', '-B', '-u', '-X', 'utf8', '-c', workerSource, directory], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const lines = createInterface({ input: process.stdout });
    const state = { process, lines, requests: new Map(), retired: false };
    active = state;
    process.once('error', () => retire(state));
    process.once('exit', () => retire(state));
    process.stdin.on('error', () => retire(state));
    lines.on('line', line => {
      let result;
      try { result = JSON.parse(line); } catch { retire(state); return; }
      const request = state.requests.get(result?.id);
      if (!request) { retire(state); return; }
      state.requests.delete(result.id);
      request.finish(result.value, result.error ? unavailable() : null);
    });
    return state;
  }

  function request(action, { text, targetLanguage, signal }) {
    if (closed) return Promise.reject(unavailable());
    if (signal?.aborted) return Promise.reject(cancelled());
    const state = active ?? start();
    if (state.requests.size >= MAX_PENDING) return Promise.reject(unavailable());
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const abandon = () => reject(cancelled());
      const timeout = setTimeout(() => retire(state), TIMEOUT_MS).unref();
      const finish = (value, error) => {
        signal?.removeEventListener('abort', abandon);
        clearTimeout(timeout);
        if (signal?.aborted) reject(cancelled());
        else if (error) reject(error);
        else resolve(value);
      };
      state.requests.set(id, { finish });
      signal?.addEventListener('abort', abandon, { once: true });
      state.process.stdin.write(JSON.stringify({ id, action, text, targetLanguage, sourceLanguage: detectKnownLanguage(text) }) + '\n', error => {
        if (error) retire(state);
      });
    });
  }

  return {
    isAvailable: () => !closed && languages().length > 0,
    languages,
    async detectLanguage(input) {
      if (closed) throw unavailable();
      const text = detectionText(input);
      if (input?.signal?.aborted) throw cancelled();
      if (!text.trim()) return null;
      const known = detectKnownLanguage(text);
      if (known) return known;
      return canonicalDetectedLanguage(await request('detect', { text, signal: input?.signal }));
    },
    supports(input) {
      if (closed || !languages().includes(input.targetLanguage)) return false;
      return request('supports', input);
    },
    translate(input) { return request('translate', input); },
    close() {
      closed = true;
      if (active) retire(active);
    },
  };
}
