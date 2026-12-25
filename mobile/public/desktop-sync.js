/* BiliNote 桌面端跨设备历史同步脚本（由 nginx 注入到桌面端 index.html 末尾）。
 * 与移动端共用 /api/history 伴随服务与 IndexedDB task-storage 数据结构，
 * 让桌面端在任意浏览器/电脑上也能看到所有设备生成的历史笔记。
 * 任何异常都会被静默吞掉，不影响桌面端原有功能。
 */
;(function () {
  if (window.__bilinoteDesktopSync) return
  window.__bilinoteDesktopSync = true

  var DB = 'keyval-store'
  var STORE = 'keyval'
  var KEY = 'task-storage'
  var LS_SEEN = 'bilinote-sync-seen-ids'
  var LS_TOMB = 'bilinote-sync-deleted-ids'
  var RELOAD_KEY = 'bilinote-sync-reload-at'
  var SYNC_INTERVAL = 8000
  var syncing = false

  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB, 1)
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
      }
      req.onsuccess = function () {
        resolve(req.result)
      }
      req.onerror = function () {
        reject(req.error)
      }
    })
  }

  function idbGet() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction(STORE, 'readonly')
          var q = tx.objectStore(STORE).get(KEY)
          q.onsuccess = function () {
            resolve(q.result || null)
          }
          q.onerror = function () {
            reject(q.error)
          }
        } catch (e) {
          reject(e)
        }
      })
    })
  }

  function idbPut(value) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          var tx = db.transaction(STORE, 'readwrite')
          tx.objectStore(STORE).put(value, KEY)
          tx.oncomplete = function () {
            resolve()
          }
          tx.onerror = function () {
            reject(tx.error)
          }
        } catch (e) {
          reject(e)
        }
      })
    })
  }

  function readList(key) {
    try {
      var v = JSON.parse(localStorage.getItem(key) || '[]')
      return Array.isArray(v) ? v : []
    } catch (e) {
      return []
    }
  }

  function writeList(key, arr) {
    try {
      localStorage.setItem(key, JSON.stringify(arr.slice(-1000)))
    } catch (e) {}
  }

  function emptyTranscript() {
    return { full_text: '', language: '', raw: null, segments: [] }
  }

  function emptyAudioMeta() {
    return {
      cover_url: '',
      duration: 0,
      file_path: '',
      platform: '',
      raw_info: null,
      title: '',
      video_id: '',
    }
  }

  function reconstructVideoUrl(meta) {
    if (!meta) return ''
    var raw = meta.raw_info || {}
    if (typeof raw.webpage_url === 'string' && raw.webpage_url) return raw.webpage_url
    var platform = meta.platform || ''
    var vid = String(meta.video_id || '')
    if (platform === 'bilibili' && vid) {
      var m = vid.match(/^(BV[0-9A-Za-z]+)(?:_p(\d+))?/)
      if (m) return 'https://www.bilibili.com/video/' + m[1] + (m[2] ? '?p=' + m[2] : '')
    }
    if (platform === 'youtube' && vid) return 'https://www.youtube.com/watch?v=' + vid
    if (platform === 'local') return raw.path || meta.file_path || ''
    return ''
  }

  function buildBaseForm(detail, defaults) {
    var meta = detail.audio_meta || {}
    return {
      video_url: reconstructVideoUrl(meta),
      platform: meta.platform || 'bilibili',
      quality: 'medium',
      model_name: (defaults && defaults.model_name) || '',
      provider_id: (defaults && defaults.provider_id) || '',
      style: 'minimal',
      extras: '',
      format: [],
    }
  }

  function makeTask(detail, defaults) {
    var form = buildBaseForm(detail, defaults)
    return {
      id: detail.id,
      status: detail.status,
      markdown: detail.markdown || '',
      transcript: detail.transcript || emptyTranscript(),
      audioMeta: detail.audio_meta || emptyAudioMeta(),
      createdAt: detail.createdAt || new Date().toISOString(),
      formData: form,
      platform: form.platform,
      statusMessage: detail.message || '',
      remoteUpdatedAt: detail.updatedAt,
    }
  }

  function mergeIntoTask(task, detail, defaults) {
    var baseForm = buildBaseForm(detail, defaults)
    var fd = Object.assign({}, baseForm, task.formData || {})
    if (!fd.model_name && baseForm.model_name) fd.model_name = baseForm.model_name
    if (!fd.provider_id && baseForm.provider_id) fd.provider_id = baseForm.provider_id
    if (!fd.video_url && baseForm.video_url) fd.video_url = baseForm.video_url
    if (!fd.platform) fd.platform = baseForm.platform

    var localLatest = Array.isArray(task.markdown)
      ? (task.markdown[0] && task.markdown[0].content) || ''
      : task.markdown || ''

    if (detail.markdown && detail.markdown !== localLatest) {
      var newVersion = {
        ver_id: task.id + '-' + Math.random().toString(36).slice(2) + Date.now().toString(36),
        content: detail.markdown,
        style: fd.style || 'minimal',
        model_name: fd.model_name || '',
        created_at: detail.updatedAt
          ? new Date(detail.updatedAt * 1000).toISOString()
          : new Date().toISOString(),
      }
      var prev = task.markdown
      var prevVersions = Array.isArray(prev)
        ? prev
        : prev
          ? [
              {
                ver_id: task.id + '-' + Math.random().toString(36).slice(2) + Date.now().toString(36),
                content: prev,
                style: (task.formData && task.formData.style) || '',
                model_name: (task.formData && task.formData.model_name) || '',
                created_at: task.createdAt || new Date().toISOString(),
              },
            ]
          : []
      task.markdown = [newVersion].concat(prevVersions)
    }

    if (
      detail.transcript &&
      ((detail.transcript.segments && detail.transcript.segments.length) ||
        detail.transcript.full_text)
    ) {
      task.transcript = detail.transcript
    }
    if (detail.audio_meta && Object.keys(detail.audio_meta).length) {
      task.audioMeta = detail.audio_meta
    }
    var nextStatus = detail.status
    var nextMessage = detail.message || ''
    if (
      task.status === 'SUCCESS' &&
      localLatest &&
      detail.status !== 'SUCCESS' &&
      detail.status !== 'FAILED'
    ) {
      nextStatus = 'SUCCESS'
      nextMessage = ''
    }
    task.formData = fd
    task.platform = task.platform || fd.platform
    task.status = nextStatus
    task.statusMessage = nextMessage || (nextStatus === task.status ? task.statusMessage : '')
    task.remoteUpdatedAt = detail.updatedAt
    return task
  }

  function shouldReload() {
    try {
      var last = Number(sessionStorage.getItem(RELOAD_KEY) || '0')
      if (Date.now() - last < 6000) return false
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
      return true
    } catch (e) {
      return false
    }
  }

  function sync() {
    if (syncing) return
    if (document.visibilityState === 'hidden') return
    syncing = true
    var structural = false
    var changed = false

    idbGet()
      .then(function (raw) {
        var state = raw ? JSON.parse(raw) : { state: { tasks: [], currentTaskId: null }, version: 0 }
        if (!state.state) state.state = { tasks: [], currentTaskId: null }
        var tasks = Array.isArray(state.state.tasks) ? state.state.tasks : []

        var currentIds = tasks.map(function (t) {
          return t.id
        })
        var seen = readList(LS_SEEN)
        var tomb = readList(LS_TOMB)

        // 桌面端本地删除检测：之前见过、现在消失且未打墓碑 → 同步删除服务端记录
        var deletedNow = seen.filter(function (id) {
          return currentIds.indexOf(id) === -1 && tomb.indexOf(id) === -1
        })
        if (deletedNow.length) {
          tomb = tomb.concat(deletedNow)
          writeList(LS_TOMB, tomb)
          deletedNow.forEach(function (id) {
            fetch('/api/history/tasks/' + encodeURIComponent(id), { method: 'DELETE' }).catch(
              function () {},
            )
          })
        }
        writeList(LS_SEEN, currentIds)

        var defaults = { model_name: '', provider_id: '' }
        return fetch('/api/model_list')
          .then(function (r) {
            return r.json()
          })
          .catch(function () {
            return null
          })
          .then(function (ml) {
            var first = ml && ml.code === 0 && ml.data && ml.data[0]
            if (first) {
              defaults.model_name = first.model_name || ''
              defaults.provider_id = first.provider_id || ''
            }
            return fetch('/api/history/tasks').then(function (r) {
              return r.json()
            })
          })
          .then(function (listRes) {
            if (!listRes || listRes.code !== 0) return
            var summaries = Array.isArray(listRes.data) ? listRes.data : []
            var serverIds = summaries.map(function (s) {
              return s.id
            })
            var localMap = {}
            tasks.forEach(function (t) {
              localMap[t.id] = t
            })

            var chain = Promise.resolve()
            summaries.forEach(function (s) {
              if (tomb.indexOf(s.id) !== -1) return
              var local = localMap[s.id]
              var need =
                !local || !local.remoteUpdatedAt || s.updatedAt > local.remoteUpdatedAt
              if (!need) return
              chain = chain.then(function () {
                return fetch('/api/history/tasks/' + encodeURIComponent(s.id))
                  .then(function (r) {
                    return r.json()
                  })
                  .then(function (dres) {
                    if (!dres || dres.code !== 0 || !dres.data) return
                    if (local) {
                      mergeIntoTask(local, dres.data, defaults)
                    } else {
                      var t = makeTask(dres.data, defaults)
                      tasks.push(t)
                      localMap[t.id] = t
                      structural = true
                    }
                    changed = true
                  })
                  .catch(function () {})
              })
            })

            return chain.then(function () {
              // 其他设备删除的任务：服务端已不存在且本地已同步过的任务移除
              var beforeLen = tasks.length
              tasks = tasks.filter(function (t) {
                if (!t.remoteUpdatedAt || t.remoteUpdatedAt <= 0) return true
                return serverIds.indexOf(t.id) !== -1
              })
              if (tasks.length !== beforeLen) {
                structural = true
                changed = true
              }
              if (!changed) return
              tasks.sort(function (a, b) {
                return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
              })
              state.state.tasks = tasks
              return idbPut(JSON.stringify(state)).then(function () {
                writeList(
                  LS_SEEN,
                  tasks.map(function (t) {
                    return t.id
                  }),
                )
                if (structural && shouldReload()) {
                  setTimeout(function () {
                    location.reload()
                  }, 300)
                }
              })
            })
          })
      })
      .catch(function () {})
      .then(function () {
        syncing = false
      })
  }

  setTimeout(function () {
    sync()
    setInterval(sync, SYNC_INTERVAL)
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') sync()
    })
  }, 2500)
})()
