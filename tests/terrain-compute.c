// Run instrumented terrain GLSL on Mesa llvmpipe without a display or drawing.
// Read a compute shader from stdin and return one integer per invocation.
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES3/gl31.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv) {
  if (argc != 2) return 1;
  int n = atoi(argv[1]);
  if (n < 1 || n > 1024) return 1;
  EGLDisplay display = eglGetPlatformDisplay(EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, NULL);
  if (!eglInitialize(display, NULL, NULL)) return 77;
  EGLint attrib[] = {EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE};
  EGLContext ctx = eglCreateContext(display, EGL_NO_CONFIG_KHR, EGL_NO_CONTEXT, attrib);
  if (!ctx || !eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, ctx)) return 77;
  if (!strstr((const char *)glGetString(GL_RENDERER), "llvmpipe")) return 77;
  char *source = NULL;
  size_t size = 0;
  if (getdelim(&source, &size, 0, stdin) < 0) return 1;
  GLuint shader = glCreateShader(GL_COMPUTE_SHADER);
  const char *code = source;
  glShaderSource(shader, 1, &code, NULL);
  free(source);
  glCompileShader(shader);
  GLuint program = glCreateProgram();
  glAttachShader(program, shader);
  glLinkProgram(program);
  GLint linked;
  glGetProgramiv(program, GL_LINK_STATUS, &linked);
  if (!linked) {
    char log[8192];
    glGetShaderInfoLog(shader, sizeof(log), NULL, log);
    fprintf(stderr, "%s\n", log);
    glGetProgramInfoLog(program, sizeof(log), NULL, log);
    fprintf(stderr, "%s\n", log);
    return 1;
  }
  glUseProgram(program);
  GLuint buf;
  glGenBuffers(1, &buf);
  glBindBufferBase(GL_SHADER_STORAGE_BUFFER, 0, buf);
  glBufferData(GL_SHADER_STORAGE_BUFFER, sizeof(int) * n, NULL, GL_DYNAMIC_READ);
  glDispatchCompute(n, 1, 1);
  glMemoryBarrier(GL_BUFFER_UPDATE_BARRIER_BIT);
  int *counts = glMapBufferRange(GL_SHADER_STORAGE_BUFFER, 0, sizeof(int) * n, GL_MAP_READ_BIT);
  if (!counts || glGetError()) return 1;
  for (int i = 0; i < n; i++) printf("%d\n", counts[i]);
  glUnmapBuffer(GL_SHADER_STORAGE_BUFFER);
}
