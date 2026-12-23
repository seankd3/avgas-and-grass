#include <cuda_runtime.h>
#include <algorithm>
#include <cmath>

// Landscape evolution on a 10 m lattice. Runoff divides among every lower
// neighbour in proportion to its slope, so a channel can run in any
// direction. Following the single steepest of eight neighbours carves
// long straight grooves along the axes and diagonals.
constexpr float cell = 10.f;
constexpr float SPREAD = 1.7f;

__device__ inline bool rim(int n, int i) {
  return i<n || i>=n*(n-1) || i%n==0 || i%n==n-1;
}

__global__ void disperse(int n, const float *h, float *total) {
  int i=blockIdx.x*blockDim.x+threadIdx.x;
  if (i>=n*n) return;
  float sum=0;
  if (!rim(n,i)) for (int y=-1; y<=1; ++y) for (int x=-1; x<=1; ++x) {
    if (!(x || y)) continue;
    float s=(h[i]-h[i+y*n+x])/((x && y) ? 1.41421356f*cell : cell);
    if (s>0) sum+=powf(s,SPREAD);
  }
  total[i]=sum;
}

// Hard beds dip gently across the range and undulate with the rock belts.
// Water saws quickly through the soft ones and leaves the others as steps.
__device__ inline float bed(float x, float z, float h, float belt) {
  float t=(h+.11f*x-.06f*z)/112.f+3.4f*belt;
  float f=t-floorf(t);
  float up=fminf(1.f,fmaxf(0.f,(f-.12f)/.2f)), down=fminf(1.f,fmaxf(0.f,(f-.55f)/.2f));
  return up*up*(3-2*up)*(1-down*down*(3-2*down));
}

__global__ void evolve(int n, float strength, const float *h, const float *area, const float *total,
                       const unsigned char *free, const unsigned char *rock, float *next, float *runoff) {
  int i=blockIdx.x*blockDim.x+threadIdx.x;
  if (i>=n*n) return;
  if (rim(n,i)) {
    next[i]=h[i];
    runoff[i]=cell*cell;
    return;
  }
  float here=h[i], belt=rock[i]*(1.f/255);
  float hard=bed((i%n)*cell,(i/n)*cell,here,belt)*fminf(1.f,fmaxf(0.f,(here-140.f)/300.f));
  float repose=.92f+.62f*belt+.55f*hard;
  float inflow=cell*cell, lowest=0, slide=0, mean=0;
  for (int y=-1; y<=1; ++y) for (int x=-1; x<=1; ++x) {
    if (!(x || y)) continue;
    int j=i+y*n+x;
    float length=(x && y) ? 1.41421356f*cell : cell;
    float rise=h[j]-here, s=rise/length;
    if (s>0 && total[j]>0) inflow+=area[j]*powf(s,SPREAD)/total[j];
    lowest=fmaxf(lowest,-s);
    // Loose rock moves on past the angle of repose, shared by both cells.
    float excess=fmaxf(fabsf(rise)-repose*length,0.f);
    slide+=copysignf(excess,rise)*((x && y) ? .70710678f : 1.f);
    mean+=rise*((x && y) ? .05f : .2f);
  }
  // Frost and avalanches keep cutting right up to the crest, where there is
  // hardly any water. Chutes follow the weak rock.
  float cut=strength*(1.35f-.8f*hard)*(1.75f-1.5f*belt)*sqrtf(area[i]+2600.f)*lowest;
  cut=fminf(cut,.22f*lowest*cell);
  float move=free[i]*(1.f/255);
  next[i]=here+move*(.04f*slide+.007f*mean-cut);
  runoff[i]=.5f*(area[i]+inflow);
}

#define GPU(expr) do { cudaError_t e=(expr); if(e!=cudaSuccess) return cudaGetErrorString(e); } while(0)
extern "C" const char *carve(int n, int steps, float strength, float *height, float *drained,
                             const unsigned char *free, const unsigned char *rock) {
  float *h,*next,*area,*runoff,*total;
  unsigned char *move,*belt;
  size_t count=size_t(n)*n, bytes=count*sizeof(float);
  for (auto p : {&h,&next,&area,&runoff,&total}) GPU(cudaMalloc(p,bytes));
  for (auto p : {&move,&belt}) GPU(cudaMalloc(p,count));
  std::fill(drained,drained+count,cell*cell);
  GPU(cudaMemcpy(h,height,bytes,cudaMemcpyHostToDevice));
  GPU(cudaMemcpy(area,drained,bytes,cudaMemcpyHostToDevice));
  GPU(cudaMemcpy(move,free,count,cudaMemcpyHostToDevice));
  GPU(cudaMemcpy(belt,rock,count,cudaMemcpyHostToDevice));
  int blocks=(count+255)/256;
  for (int t=0; t<steps; ++t) {
    disperse<<<blocks,256>>>(n,h,total);
    // Let the catchments fill before the first cut.
    evolve<<<blocks,256>>>(n,t<steps/8 ? 0.f : strength,h,area,total,move,belt,next,runoff);
    GPU(cudaGetLastError());
    std::swap(h,next);
    std::swap(area,runoff);
    // Yield the desktop's shared GPU between short batches.
    if (t%16==15) GPU(cudaDeviceSynchronize());
  }
  GPU(cudaMemcpy(height,h,bytes,cudaMemcpyDeviceToHost));
  GPU(cudaMemcpy(drained,area,bytes,cudaMemcpyDeviceToHost));
  for (auto p : {h,next,area,runoff,total}) GPU(cudaFree(p));
  for (auto p : {move,belt}) GPU(cudaFree(p));
  return nullptr;
}
