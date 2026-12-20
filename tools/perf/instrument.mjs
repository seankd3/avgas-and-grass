// Self-contained browser instrumentation injected via page.addInitScript().
// Works on any unmodified commit so before/after comparisons stay identical.

function installPerf() {
  const passes = ['worldShadow', 'world', 'reflection', 'post', 'upscale', 'cockpitShadow', 'cockpit', 'other']
  const emptyCounts = () => ({ calls: 0, tris: 0, points: 0, instancedCalls: 0 })

  function makeState() {
    const perPassCalls = {}
    const perPassGpuMs = {}
    for (const p of passes) {
      perPassCalls[p] = []
      perPassGpuMs[p] = []
    }
    return {
      recording: false,
      label: 'init',
      startTime: 0,
      frameIntervals: [],
      cpuMs: [],
      totalGpuMs: [],
      perPassGpuMs,
      calls: [],
      tris: [],
      instancedCalls: [],
      programSwitches: [],
      uniquePrograms: [],
      texUploads: [],
      bufUploads: [],
      copyFbCalls: [],
      audioParamCalls: [],
      audioState: 'none',
      perPassCalls,
      perPassTris: Object.fromEntries(passes.map((p) => [p, []])),
      longTasks: [],
      heapSamples: [],
      drawingBuffer: { width: 0, height: 0 },
      rendererInfo: '',
      dpr: window.devicePixelRatio,
    }
  }

  let state = makeState()
  let lastRaf = 0

  // Per-frame WebGL accumulators, reset at each animation frame boundary.
  let frameGl = null
  let glCtx = null
  let timerExt = null
  let activeQueryEntry = null
  let activeSubQuery = null
  let activePass = null
  let lastDisjoint = false
  let rafSeq = 0
  const queryMap = new WeakMap()
  const frameBatches = new Map()

  function resetFrameGl() {
    frameGl = {
      seenWorldColor: false,
      seenPost: false,
      inUpscale: false,
      inCockpitPass: false,
      currentFbo: null,
      worldFbo: null,
      vpW: glCtx ? glCtx.drawingBufferWidth : 0,
      vpH: glCtx ? glCtx.drawingBufferHeight : 0,
      calls: 0,
      tris: 0,
      points: 0,
      instancedCalls: 0,
      programSwitches: 0,
      programs: new Set(),
      texUploads: 0,
      bufUploads: 0,
      copyFbCalls: 0,
      audioParamCalls: 0,
      pass: Object.fromEntries(passes.map((p) => [p, emptyCounts()])),
    }
  }

  // Long tasks observer (> 50 ms main-thread blocks).
  try {
    const obs = new PerformanceObserver((list) => {
      if (!state.recording) return
      for (const entry of list.getEntries()) {
        state.longTasks.push({
          start: Math.round(entry.startTime - state.startTime),
          duration: Math.round(entry.duration * 100) / 100,
        })
      }
    })
    obs.observe({ type: 'longtask', buffered: false })
  } catch {
    /* longtask observer unavailable */
  }

  function wrapWebGL2(gl) {
    if (gl.__perfWrapped) return gl
    gl.__perfWrapped = true
    glCtx = gl
    resetFrameGl()

    const orig = {
      getExtension: gl.getExtension.bind(gl),
      getParameter: gl.getParameter.bind(gl),
      createQuery: gl.createQuery.bind(gl),
      deleteQuery: gl.deleteQuery.bind(gl),
      beginQuery: gl.beginQuery.bind(gl),
      endQuery: gl.endQuery.bind(gl),
      getQueryParameter: gl.getQueryParameter.bind(gl),
      bindFramebuffer: gl.bindFramebuffer.bind(gl),
      viewport: gl.viewport.bind(gl),
      clear: gl.clear.bind(gl),
      useProgram: gl.useProgram.bind(gl),
      drawElements: gl.drawElements.bind(gl),
      drawArrays: gl.drawArrays.bind(gl),
      drawElementsInstanced: gl.drawElementsInstanced.bind(gl),
      drawArraysInstanced: gl.drawArraysInstanced.bind(gl),
      texImage2D: gl.texImage2D.bind(gl),
      texSubImage2D: gl.texSubImage2D.bind(gl),
      copyTexSubImage2D: gl.copyTexSubImage2D.bind(gl),
      bufferData: gl.bufferData.bind(gl),
      bufferSubData: gl.bufferSubData.bind(gl),
    }

    const dbg = orig.getExtension('WEBGL_debug_renderer_info')
    state.rendererInfo = String(orig.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER))

    function switchPass(pass) {
      if (!passes.includes(pass)) pass = 'other'
      if (!activeQueryEntry || !timerExt) {
        activePass = pass
        return
      }
      if (activePass === pass && activeSubQuery) return
      if (activeSubQuery) {
        orig.endQuery(timerExt.TIME_ELAPSED_EXT)
        activeSubQuery = null
      }
      const q = orig.createQuery()
      if (q) {
        orig.beginQuery(timerExt.TIME_ELAPSED_EXT, q)
        activeQueryEntry.subs.push({ pass, q })
        activeSubQuery = q
      }
      activePass = pass
    }

    function isWorldTarget(f) {
      if (f.currentFbo === null || f.vpW === f.vpH) return false
      if (f.worldFbo !== null) return f.currentFbo === f.worldFbo
      const bw = glCtx ? glCtx.drawingBufferWidth : 0
      const bh = glCtx ? glCtx.drawingBufferHeight : 0
      if (bw > 0 && bh > 0 && f.vpH > 0) {
        const aspectMatch = Math.abs(f.vpW / f.vpH - bw / bh) < 0.04
        return aspectMatch && f.vpW >= Math.max(480, bw * 0.48)
      }
      return f.vpW > 768
    }

    function resolveDrawPass(mode, count, instanced) {
      const f = frameGl
      if (mode === 4 && count === 3 && !instanced) {
        if (f.inUpscale) return 'upscale'
        if (f.currentFbo === null) f.seenPost = true
        return 'post'
      }
      if (f.currentFbo !== null) {
        if (f.vpW === f.vpH) {
          return f.seenWorldColor || f.seenPost || f.inUpscale || f.inCockpitPass ? 'cockpitShadow' : 'worldShadow'
        }
        if (isWorldTarget(f)) {
          f.worldFbo = f.currentFbo
          f.seenWorldColor = true
          return 'world'
        }
        return 'reflection'
      }
      if (f.inCockpitPass) return 'cockpit'
      if (f.inUpscale) return 'upscale'
      f.seenWorldColor = true
      return 'world'
    }

    function trisFor(mode, count, instances) {
      if (mode === 4) return Math.floor(count / 3) * instances // TRIANGLES
      if (mode === 5 || mode === 6) return Math.max(0, count - 2) * instances // STRIP / FAN
      return 0
    }

    function recordDraw(mode, count, instances, instanced) {
      const pass = resolveDrawPass(mode, count, instanced)
      switchPass(pass)
      const f = frameGl
      const tris = trisFor(mode, count, instances)
      const pts = mode === 0 ? count * instances : 0
      f.calls++
      f.tris += tris
      f.points += pts
      if (instanced) f.instancedCalls++
      const bucket = f.pass[pass] || f.pass.other
      bucket.calls++
      bucket.tris += tris
      bucket.points += pts
      if (instanced) bucket.instancedCalls++
    }

    gl.getExtension = function (name) {
      const ext = orig.getExtension(name)
      if (name === 'EXT_disjoint_timer_query_webgl2' && ext) timerExt = ext
      return ext
    }

    gl.getParameter = function (pname) {
      const val = orig.getParameter(pname)
      if (timerExt && pname === timerExt.GPU_DISJOINT_EXT) lastDisjoint = !!val
      return val
    }

    gl.beginQuery = function (target, query) {
      if (timerExt && target === timerExt.TIME_ELAPSED_EXT) {
        let batch = frameBatches.get(rafSeq)
        if (!batch) {
          batch = { id: rafSeq, expected: 0, resolved: 0, totalNs: 0, byPass: {}, disjoint: false, recorded: false }
          frameBatches.set(rafSeq, batch)
        }
        batch.expected++
        const entry = { subs: [], recorded: false, batch }
        queryMap.set(query, entry)
        activeQueryEntry = entry
        activeSubQuery = null
        activePass = null
        return
      }
      return orig.beginQuery(target, query)
    }

    gl.endQuery = function (target) {
      if (timerExt && target === timerExt.TIME_ELAPSED_EXT && activeQueryEntry) {
        if (activeSubQuery) {
          orig.endQuery(timerExt.TIME_ELAPSED_EXT)
          activeSubQuery = null
        }
        activeQueryEntry = null
        activePass = null
        return
      }
      return orig.endQuery(target)
    }

    gl.getQueryParameter = function (query, pname) {
      const entry = queryMap.get(query)
      if (!entry) return orig.getQueryParameter(query, pname)
      if (pname === gl.QUERY_RESULT_AVAILABLE) {
        for (let i = 0; i < entry.subs.length; i++) {
          if (!orig.getQueryParameter(entry.subs[i].q, gl.QUERY_RESULT_AVAILABLE)) return false
        }
        return true
      }
      if (pname === gl.QUERY_RESULT) {
        let totalNs = 0
        const byPass = {}
        for (let i = 0; i < entry.subs.length; i++) {
          const { pass, q } = entry.subs[i]
          const ns = Number(orig.getQueryParameter(q, gl.QUERY_RESULT)) || 0
          totalNs += ns
          byPass[pass] = (byPass[pass] || 0) + ns / 1e6
        }
        if (!entry.recorded) {
          entry.recorded = true
          const b = entry.batch
          b.resolved++
          if (lastDisjoint) b.disjoint = true
          b.totalNs += totalNs
          for (const [k, v] of Object.entries(byPass)) b.byPass[k] = (b.byPass[k] || 0) + v
          if (b.resolved >= b.expected && !b.recorded) {
            b.recorded = true
            frameBatches.delete(b.id)
            if (state.recording && !b.disjoint) {
              state.totalGpuMs.push(b.totalNs / 1e6)
              for (const p of passes) state.perPassGpuMs[p].push(b.byPass[p] || 0)
            }
          }
        }
        return totalNs
      }
      return orig.getQueryParameter(query, pname)
    }

    gl.deleteQuery = function (query) {
      const entry = queryMap.get(query)
      if (entry) {
        if (!entry.recorded) {
          entry.recorded = true
          const b = entry.batch
          b.disjoint = true
          b.resolved++
          if (b.resolved >= b.expected) frameBatches.delete(b.id)
        }
        for (let i = 0; i < entry.subs.length; i++) orig.deleteQuery(entry.subs[i].q)
        queryMap.delete(query)
      }
      return orig.deleteQuery(query)
    }

    gl.bindFramebuffer = function (target, fbo) {
      if (target === gl.FRAMEBUFFER || target === gl.DRAW_FRAMEBUFFER) {
        frameGl.currentFbo = fbo
      }
      return orig.bindFramebuffer(target, fbo)
    }

    gl.viewport = function (x, y, w, h) {
      frameGl.vpW = w
      frameGl.vpH = h
      return orig.viewport(x, y, w, h)
    }

    gl.clear = function (mask) {
      const f = frameGl
      if (f.currentFbo !== null) {
        let pass
        if (f.vpW === f.vpH) {
          pass = f.seenWorldColor || f.seenPost || f.inUpscale || f.inCockpitPass ? 'cockpitShadow' : 'worldShadow'
        } else if (isWorldTarget(f)) {
          f.worldFbo = f.currentFbo
          pass = 'world'
        } else if (
          f.seenWorldColor &&
          f.worldFbo !== null &&
          glCtx &&
          glCtx.drawingBufferHeight > 0 &&
          f.vpH > 0 &&
          Math.abs(f.vpW / f.vpH - glCtx.drawingBufferWidth / glCtx.drawingBufferHeight) < 0.05
        ) {
          pass = 'post'
        } else {
          pass = 'reflection'
        }
        switchPass(pass)
      } else {
        const depthOnly = !(mask & gl.COLOR_BUFFER_BIT) && !!(mask & gl.DEPTH_BUFFER_BIT)
        if (depthOnly && (f.seenWorldColor || f.inUpscale || f.seenPost)) {
          f.inUpscale = false
          f.inCockpitPass = true
          switchPass('cockpit')
        } else if (f.inCockpitPass) {
          switchPass('cockpit')
        } else if (f.inUpscale) {
          switchPass('upscale')
        } else if (f.worldFbo !== null && f.seenWorldColor) {
          f.seenPost = true
          switchPass('post')
        } else {
          switchPass('world')
        }
      }
      return orig.clear(mask)
    }

    let lastProgram = null
    gl.useProgram = function (prog) {
      if (prog !== lastProgram) {
        frameGl.programSwitches++
        lastProgram = prog
      }
      if (prog) frameGl.programs.add(prog)
      return orig.useProgram(prog)
    }

    gl.drawElements = function (mode, count, type, offset) {
      recordDraw(mode, count, 1, false)
      return orig.drawElements(mode, count, type, offset)
    }
    gl.drawArrays = function (mode, first, count) {
      recordDraw(mode, count, 1, false)
      return orig.drawArrays(mode, first, count)
    }
    gl.drawElementsInstanced = function (mode, count, type, offset, instanceCount) {
      recordDraw(mode, count, instanceCount, true)
      return orig.drawElementsInstanced(mode, count, type, offset, instanceCount)
    }
    gl.drawArraysInstanced = function (mode, first, count, instanceCount) {
      recordDraw(mode, count, instanceCount, true)
      return orig.drawArraysInstanced(mode, first, count, instanceCount)
    }
    gl.texImage2D = function (...args) {
      frameGl.texUploads++
      return orig.texImage2D(...args)
    }
    gl.texSubImage2D = function (...args) {
      frameGl.texUploads++
      return orig.texSubImage2D(...args)
    }
    gl.copyTexSubImage2D = function (...args) {
      frameGl.copyFbCalls++
      frameGl.inUpscale = true
      frameGl.seenWorldColor = true
      switchPass('upscale')
      return orig.copyTexSubImage2D(...args)
    }
    gl.bufferData = function (...args) {
      frameGl.bufUploads++
      return orig.bufferData(...args)
    }
    gl.bufferSubData = function (...args) {
      frameGl.bufUploads++
      return orig.bufferSubData(...args)
    }

    return gl
  }

  const origGetContext = HTMLCanvasElement.prototype.getContext
  let gpuCanvas = null
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const ctx = origGetContext.call(this, type, attrs)
    if (type === 'webgl2' && ctx && this.id === 'view') return wrapWebGL2(ctx)
    if (type === 'webgpu' && ctx && this.id === 'view') {
      gpuCanvas = this
      if (!frameGl) resetFrameGl()
    }
    return ctx
  }

  // Native WebGPU instrumentation: count draw calls, triangles, render bundles,
  // pipeline switches, and GPU buffer/texture uploads alongside WebGPU timestamps.
  let gpuActive = false
  if (typeof GPUAdapter !== 'undefined' && GPUAdapter.prototype.requestDevice) {
    const origReqDev = GPUAdapter.prototype.requestDevice
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const dev = await origReqDev.apply(this, args)
      if (!dev.__perfWrapped) {
        dev.__perfWrapped = true
        gpuActive = true
        const info = this.info || {}
        const label = info.description || [info.vendor, info.architecture, info.device].filter(Boolean).join(' ')
        state.rendererInfo = label ? `WebGPU (${label})` : 'WebGPU'
        if (!frameGl) resetFrameGl()
        const origWriteBuf = dev.queue.writeBuffer.bind(dev.queue)
        dev.queue.writeBuffer = function (...wArgs) {
          if (frameGl) frameGl.bufUploads++
          return origWriteBuf(...wArgs)
        }
        const origWriteTex = dev.queue.writeTexture.bind(dev.queue)
        dev.queue.writeTexture = function (...wArgs) {
          if (frameGl) frameGl.texUploads++
          return origWriteTex(...wArgs)
        }
        const origEnc = dev.createCommandEncoder.bind(dev)
        dev.createCommandEncoder = function (...eArgs) {
          const enc = origEnc(...eArgs)
          const origPass = enc.beginRenderPass.bind(enc)
          enc.beginRenderPass = function (...pArgs) {
            const pass = origPass(...pArgs)
            let lastPipe = null
            const origSetPipe = pass.setPipeline.bind(pass)
            pass.setPipeline = function (pipe) {
              if (frameGl && pipe !== lastPipe) {
                frameGl.programSwitches++
                frameGl.programs.add(pipe)
                lastPipe = pipe
              }
              return origSetPipe(pipe)
            }
            const origDraw = pass.draw.bind(pass)
            pass.draw = function (vCount, instCount = 1, ...rest) {
              if (frameGl) {
                frameGl.calls++
                frameGl.tris += Math.floor(vCount / 3) * instCount
                if (instCount > 1) frameGl.instancedCalls++
              }
              return origDraw(vCount, instCount, ...rest)
            }
            const origDrawIdx = pass.drawIndexed.bind(pass)
            pass.drawIndexed = function (iCount, instCount = 1, ...rest) {
              if (frameGl) {
                frameGl.calls++
                frameGl.tris += Math.floor(iCount / 3) * instCount
                if (instCount > 1) frameGl.instancedCalls++
              }
              return origDrawIdx(iCount, instCount, ...rest)
            }
            const origBundles = pass.executeBundles?.bind(pass)
            if (origBundles) {
              pass.executeBundles = function (bundles) {
                if (frameGl) frameGl.calls += bundles.length
                return origBundles(bundles)
              }
            }
            return pass
          }
          return enc
        }
      }
      return dev
    }
  }

  // Track AudioContext state and per-frame AudioParam scheduling volume.
  let audioCtx = null
  const OrigAudioContext = window.AudioContext
  if (OrigAudioContext) {
    window.AudioContext = function (...args) {
      const ctx = new OrigAudioContext(...args)
      audioCtx = ctx
      return ctx
    }
    window.AudioContext.prototype = OrigAudioContext.prototype
  }
  if (typeof AudioParam !== 'undefined') {
    for (const fn of ['setTargetAtTime', 'setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime']) {
      const origFn = AudioParam.prototype[fn]
      if (!origFn) continue
      AudioParam.prototype[fn] = function (...args) {
        if (frameGl) frameGl.audioParamCalls++
        return origFn.apply(this, args)
      }
    }
  }

  // Wrap requestAnimationFrame to measure main-thread frame duration and frame intervals.
  const origRaf = window.requestAnimationFrame.bind(window)
  let heapEvery = 0
  let pendingGrab = null
  window.__perfGrabCanvas = () => new Promise((resolve) => { pendingGrab = resolve })
  window.requestAnimationFrame = function (cb) {
    return origRaf(function (now) {
      rafSeq++
      if (glCtx || gpuActive) resetFrameGl()
      const t0 = performance.now()
      try {
        cb(now)
      } finally {
        if (pendingGrab) {
          const resolve = pendingGrab
          pendingGrab = null
          const c = gpuCanvas || document.querySelector('canvas')
          resolve(c ? c.toDataURL('image/png') : null)
        }
        const cpu = performance.now() - t0
        if (state.recording && frameGl && frameGl.calls > 0) {
          if (lastRaf > 0) state.frameIntervals.push(now - lastRaf)
          lastRaf = now
          state.cpuMs.push(cpu)
          state.calls.push(frameGl.calls)
          state.tris.push(frameGl.tris)
          state.instancedCalls.push(frameGl.instancedCalls)
          state.programSwitches.push(frameGl.programSwitches)
          state.uniquePrograms.push(frameGl.programs.size)
          state.texUploads.push(frameGl.texUploads)
          state.bufUploads.push(frameGl.bufUploads)
          state.copyFbCalls.push(frameGl.copyFbCalls)
          state.audioParamCalls.push(frameGl.audioParamCalls)
          if (audioCtx) state.audioState = audioCtx.state
          for (const p of passes) {
            state.perPassCalls[p].push(frameGl.pass[p].calls)
            state.perPassTris[p].push(frameGl.pass[p].tris)
          }
          if (glCtx) {
            state.drawingBuffer.width = glCtx.drawingBufferWidth
            state.drawingBuffer.height = glCtx.drawingBufferHeight
          } else if (gpuCanvas) {
            state.drawingBuffer.width = gpuCanvas.width
            state.drawingBuffer.height = gpuCanvas.height
          }
          if (++heapEvery % 15 === 0 && performance.memory) {
            state.heapSamples.push(performance.memory.usedJSHeapSize / 1e6)
          }
        }
      }
    })
  }

  window.__perf = {
    start(label) {
      const info = state.rendererInfo
      state = makeState()
      state.rendererInfo = info
      state.label = label
      // The live HUD returns the same smoothed value for two seconds.
      // Only the stage recorder sees the individual GPU query results.
      if (gpuActive) window.__gg?.stage?.record?.(true)
      state.recording = true
      state.startTime = performance.now()
      lastRaf = 0
      heapEvery = 0
      if (performance.memory) state.heapSamples.push(performance.memory.usedJSHeapSize / 1e6)
    },
    stop() {
      state.recording = false
      const durationMs = performance.now() - state.startTime
      if (gpuActive) {
        const samples = window.__gg?.stage?.record?.(false)
        state.totalGpuMs = samples?.gpuMs ?? []
      }
      if (performance.memory) state.heapSamples.push(performance.memory.usedJSHeapSize / 1e6)
      return {
        label: state.label,
        durationMs,
        rendererInfo: state.rendererInfo,
        dpr: window.devicePixelRatio,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        drawingBuffer: state.drawingBuffer,
        frameIntervals: state.frameIntervals,
        cpuMs: state.cpuMs,
        totalGpuMs: state.totalGpuMs,
        perPassGpuMs: state.perPassGpuMs,
        calls: state.calls,
        tris: state.tris,
        instancedCalls: state.instancedCalls,
        programSwitches: state.programSwitches,
        uniquePrograms: state.uniquePrograms,
        texUploads: state.texUploads,
        bufUploads: state.bufUploads,
        copyFbCalls: state.copyFbCalls,
        audioParamCalls: state.audioParamCalls,
        audioState: audioCtx ? audioCtx.state : state.audioState,
        perPassCalls: state.perPassCalls,
        perPassTris: state.perPassTris,
        longTasks: state.longTasks,
        heapSamples: state.heapSamples,
      }
    },
  }
}

export const instrumentScript = `(${installPerf})()`
