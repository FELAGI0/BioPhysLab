/** Вкладка «ЭКГ»: hero-лендинг, drag&drop загрузка, разбор, последние анализы. */

import { useEffect, useRef, useState } from 'react'
import { analyzeEcg, getHistory, type HistoryItem } from '../api'
import { useAsync } from '../hooks/useAsync'
import { CopyButton } from './CopyButton'
import { DurationNote } from './DurationNote'
import { ErrorBlock } from './ErrorBlock'
import {
  IconDoctor,
  IconEcg,
  IconExplain,
  IconHistory,
  IconUpload,
} from './icons'
import { MarkdownView } from './MarkdownView'
import { ShareButton } from './ShareButton'
import { Spinner } from './Spinner'

const BUTTON =
  'bg-gradient-to-r from-emerald-500 to-teal-500 font-semibold text-white rounded-lg px-6 py-3 text-base hover:shadow-[0_0_20px_rgba(16,185,129,0.4)] disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 active:scale-95'

const MAX_IMAGE_BYTES = 5 * 1024 * 1024 // 5 МБ
const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/jpg']

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('ru-RU')
  } catch {
    return iso
  }
}

export function EcgTab() {
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [recent, setRecent] = useState<HistoryItem[]>([])
  const [mode, setMode] = useState<'study' | 'pro'>('study')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragCounter = useRef(0)

  // Освобождаем URL превью при смене файла и при размонтировании.
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  // Последние анализы (для hero-режима): первые 3 записи истории.
  useEffect(() => {
    getHistory()
      .then((data) => setRecent(data.items.slice(0, 3)))
      .catch(() => {
        // история недоступна (например, бэкенд не запущен) — просто скрываем блок
      })
  }, [])

  const { data, error, loading, run, reset } = useAsync(() =>
    file ? analyzeEcg(file, mode) : Promise.reject(new Error('Файл не выбран')),
  )

  /** Проверяет тип (png/jpg) и размер (до 5 МБ); принимает или отклоняет файл. */
  const acceptFile = (selected: File | null) => {
    setFileError(null)
    if (!selected) return
    if (!ALLOWED_TYPES.includes(selected.type)) {
      setFileError('Допустимы только изображения PNG или JPG')
      return
    }
    if (selected.size > MAX_IMAGE_BYTES) {
      setFileError('Файл слишком большой (максимум 5 МБ)')
      return
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    // Новый файл — прежний результат больше не относится к нему.
    reset()
    setFile(selected)
    setPreviewUrl(URL.createObjectURL(selected))
  }

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    acceptFile(e.target.files?.[0] ?? null)
  }

  // dragCounter: dragenter/dragleave на дочерних элементах не «мигают» —
  //enter увеличивает счётчик, leave уменьшает; активность = счётчик > 0.
  const onDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    dragCounter.current += 1
    setDragActive(true)
  }

  const onDragOver = (e: React.DragEvent) => {
    // preventDefault обязателен: без него браузер открывает файл вместо drop.
    e.preventDefault()
    setDragActive(true)
  }

  const onDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    dragCounter.current -= 1
    if (dragCounter.current <= 0) {
      dragCounter.current = 0
      setDragActive(false)
    }
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    // stopPropagation: чтобы событие не всплывло и браузер не открыл файл.
    e.stopPropagation()
    dragCounter.current = 0
    setDragActive(false)
    acceptFile(e.dataTransfer.files?.[0] ?? null)
  }

  // ===== Рабочая область (файл выбран или результат есть) =====
  if (file || data?.result) {
    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-[#16201A] border border-slate-200 dark:border-[#1F2E24] rounded-xl p-4  space-y-4 transition-colors duration-200">
          {/* Зона загрузки (drag & drop), крупная */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ')
                fileInputRef.current?.click()
            }}
            onDragEnter={onDragEnter}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            className={
              'flex flex-col items-center justify-center gap-2 min-h-[200px] p-6 rounded-xl cursor-pointer ' +
              'border-2 border-dashed border-slate-300 dark:border-[#1F2E24] transition-colors duration-200 ' +
              (dragActive
                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30'
                : 'hover:border-emerald-400 dark:hover:border-emerald-700')
            }
          >
            <IconUpload size={36} className="text-slate-500 dark:text-emerald-400" />
            <p className="text-sm text-slate-700 dark:text-emerald-200/70">
              Загрузите изображение ЭКГ
            </p>
            <p className="text-xs text-slate-400 dark:text-emerald-200/50">
              Анализ только базовых параметров: ритм, ЧСС, амплитуда и продолжительность зубцов
            </p>
            <p className="text-xs text-slate-400 dark:text-emerald-200/50">
              PNG / JPG до 5 МБ — или перетащите файл сюда
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg"
              onChange={onFileChange}
              className="hidden"
            />
          </div>

          {fileError && <ErrorBlock message={fileError} />}

          {previewUrl && (
            <div className="space-y-3">
              <img
                src={previewUrl}
                alt="Предпросмотр ЭКГ"
                className="max-h-64 rounded-lg border border-slate-200 dark:border-[#1F2E24]"
              />
              
              {/* Переключатель режимов */}
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-emerald-200/70">
                  Режим анализа
                </p>
                <div className="flex flex-col gap-2">
                  <label className="flex items-start gap-3 cursor-pointer group">
                    <input
                      type="radio"
                      name="mode"
                      value="study"
                      checked={mode === 'study'}
                      onChange={(e) => setMode(e.target.value as 'study' | 'pro')}
                      className="mt-1 h-4 w-4 text-emerald-600 focus:ring-emerald-500"
                    />
                    <div>
                      <p className="text-sm font-medium text-slate-700 dark:text-emerald-50 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
                        Учебный
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Только измерения: ритм, ЧСС, амплитуда и продолжительность зубцов
                      </p>
                    </div>
                  </label>
                  <label className="flex items-start gap-3 cursor-pointer group">
                    <input
                      type="radio"
                      name="mode"
                      value="pro"
                      checked={mode === 'pro'}
                      onChange={(e) => setMode(e.target.value as 'study' | 'pro')}
                      className="mt-1 h-4 w-4 text-emerald-600 focus:ring-emerald-500"
                    />
                    <div>
                      <p className="text-sm font-medium text-slate-700 dark:text-emerald-50 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors">
                        Профессиональный
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Полный клинический разбор с интерпретацией, диагнозами и рекомендациями
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              <button
                type="button"
                className={BUTTON + ' inline-flex items-center gap-2'}
                disabled={!file || loading}
                onClick={run}
              >
                <IconDoctor size={18} />
                {loading ? 'Анализируем...' : 'Проанализировать'}
              </button>
            </div>
          )}

          {loading && (
            <Spinner text="Анализируем ЭКГ... (обычно 10–15 секунд)" />
          )}
          {error && <ErrorBlock message={error} />}
        </div>

        {data?.result && data.result.startsWith('[OFF_TOPIC]') && (
          <div role="alert" className="bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-800 rounded-xl p-4 transition-colors duration-200">
            <p className="text-sm text-amber-800 dark:text-amber-200">{data.result.replace('[OFF_TOPIC]', '').trim()}</p>
          </div>
        )}

        {data?.result && !data.result.startsWith('[OFF_TOPIC]') && (
          <div className="bg-white dark:bg-[#16201A] border border-slate-200 dark:border-[#1F2E24] rounded-xl p-4  transition-colors duration-200">
            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
              <h3 className="text-sm font-semibold text-slate-700 dark:text-emerald-200/70">
                Результат разбора
              </h3>
              <div className="flex gap-2">
                <CopyButton content={data.result} />
                {data.id != null && <ShareButton id={data.id} />}
              </div>
            </div>
            <MarkdownView content={data.result} />
            <div className="mt-3">
              <DurationNote ms={data.duration_ms} />
            </div>
          </div>
        )}
      </div>
    )
  }

  // ===== Hero-лендинг (файла и результата нет) =====
  return (
    <div className="space-y-12">
      <section className="text-center space-y-6 pt-8 max-w-6xl mx-auto animate-fadeIn">
        <h2 className="bg-gradient-to-r from-slate-900 to-emerald-600 bg-clip-text text-3xl font-bold text-transparent dark:from-white dark:to-emerald-400 md:text-6xl">
          ИИ-анализ электрокардиограмм
        </h2>
        <p className="text-lg md:text-xl text-slate-500 dark:text-slate-400 max-w-2xl mx-auto">
          BioPhysLab измеряет базовые параметры ЭКГ — ритм, ЧСС, амплитуду
          и продолжительность зубцов — и объясняет, как он их считает.
        </p>
        <p className="text-sm md:text-base text-slate-400 dark:text-slate-500 max-w-2xl mx-auto">
          Анализ только базовых параметров: ритм, ЧСС, амплитуда и продолжительность зубцов
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-3xl mx-auto pt-4">
          <div
            className="bg-white dark:bg-gradient-to-br dark:from-slate-800 dark:to-slate-900 border border-slate-200 dark:border-[#1F2E24] rounded-2xl p-6 shadow-sm
                       hover:-translate-y-1 hover:shadow-lg transition-all duration-300 ease-in-out"
          >
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10">
              <IconEcg size={24} className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            </div>
            <p className="mb-1 text-base font-medium text-slate-700 dark:text-emerald-50">
              Анализ за 5–10 секунд
            </p>
          </div>
          <div
            className="bg-white dark:bg-gradient-to-br dark:from-slate-800 dark:to-slate-900 border border-slate-200 dark:border-[#1F2E24] rounded-2xl p-6 shadow-sm
                       hover:-translate-y-1 hover:shadow-lg transition-all duration-300 ease-in-out"
          >
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10">
              <IconExplain size={24} className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            </div>
            <p className="mb-1 text-base font-medium text-slate-700 dark:text-emerald-50">
              Объяснение каждого вывода
            </p>
          </div>
          <div
            className="bg-white dark:bg-gradient-to-br dark:from-slate-800 dark:to-slate-900 border border-slate-200 dark:border-[#1F2E24] rounded-2xl p-6 shadow-sm
                       hover:-translate-y-1 hover:shadow-lg transition-all duration-300 ease-in-out"
          >
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/10">
              <IconHistory size={24} className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
            </div>
            <p className="mb-1 text-base font-medium text-slate-700 dark:text-emerald-50">
              История исследований
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className={
            'bg-gradient-to-r from-emerald-500 to-teal-500 font-semibold text-white rounded-lg hover:shadow-[0_0_20px_rgba(16,185,129,0.4)] ' +
            'px-8 py-4 text-lg inline-flex items-center justify-center gap-2 mx-auto mt-4 w-full md:w-auto ' +
            'hover:-translate-y-1 hover:shadow-lg ' +
            'transition-all duration-300 ease-in-out active:scale-95'
          }
        >
          <IconUpload size={22} />
          Загрузить ЭКГ
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg"
          onChange={onFileChange}
          className="hidden"
        />
        {fileError && <ErrorBlock message={fileError} />}
      </section>

      {recent.length > 0 && (
        <section className="mx-auto max-w-4xl space-y-3">
          <h3 className="text-sm font-semibold text-slate-700 dark:text-emerald-200/70">
            Последние исследования
          </h3>
          <div className="grid gap-3">
            {recent.map((item) => (
              <div
                key={item.id}
                className="bg-white dark:bg-[#16201A] border border-slate-200 dark:border-[#1F2E24]
                           rounded-xl p-4 flex items-center gap-3 shadow-sm
                           hover:shadow-md transition-all duration-200"
              >
                <span className="shrink-0 text-slate-500 dark:text-emerald-400">
                  <IconEcg size={20} />
                </span>
                <div className="min-w-0">
                  <p className="text-sm text-slate-700 dark:text-emerald-50 truncate">
                    {item.request_text ?? 'Изображение ЭКГ'}
                  </p>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {formatDate(item.created_at)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
