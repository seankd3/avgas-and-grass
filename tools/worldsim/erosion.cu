#include <cuda_runtime.h>
#include <algorithm>
#include <cmath>
#include <queue>
#include <tuple>
#include <vector>

// Clockwise D8. Flood from open boundaries and the fixed tidal network.
// Discovery parents break ties on flats. Every receiver has already been
// extracted when its donor is popped, even across a spillway. Across a flat
// or a filled basin the cheapest path wins. It keeps to the deepest water
// and wanders with the grain of the ground, where a plain queue would rule
// straight diagonals.
extern "C" void route(int n, const float *bed, const float *grain, float *stage, float *area,
                      int *direction, int *order) {
  using Cell = std::tuple<float,float,int>;
  std::priority_queue<Cell, std::vector<Cell>, std::greater<Cell>> front;
  const int delta[] = {1,n+1,n,n-1,-1,-n-1,-n,1-n};
  std::fill(direction, direction+n*n, -2);
  int count = 0;
  for (int i=0; i<n*n; ++i) {
    stage[i] = std::max(0.f,bed[i]);
    area[i] = 1;
    if (bed[i]<=0 || i<n || i>=n*(n-1) || i%n==0 || i%n==n-1) {
      direction[i] = -1;
      front.emplace(stage[i],0.f,i);
    }
  }
  while (!front.empty()) {
    const auto [level,cost,i] = front.top();
    front.pop();
    order[count++] = i;
    float steepest = 0;
    for (int k=0; k<8; ++k) {
      int j=i+delta[k];
      if (j<0 || j>=n*n || std::abs(i%n-j%n)>1) continue;
      if (direction[j]==-2) {
        stage[j]=std::max(level,bed[j]);
        direction[j]=(k+4)%8;
        // Restart the count at every rise. It only ranks cells of one level.
        float reach=(k%2 ? 1.41421356f : 1.f)*(.25f+3.f*grain[j])/(1.f+.3f*(stage[j]-bed[j]));
        front.emplace(stage[j],stage[j]>level ? 0.f : cost+reach,j);
      }
      float drop=(level-stage[j]) * (k%2 ? .70710678f : 1.f);
      if (direction[i]>=0 && drop>steepest) {
        steepest=drop;
        direction[i]=k;
      }
    }
  }
  while (count) {
    int i=order[--count];
    if (direction[i]>=0) area[i+delta[direction[i]]]+=area[i];
  }
}

// Transport sediment down the actual graph. A break in grade lowers
// transport capacity. The excess settles and the rest reaches tidewater.
extern "C" void deposit(int n, const float *stage, const int *direction,
                        const int *order, float *load, float *settled) {
  const int delta[] = {1,n+1,n,n-1,-1,-n-1,-n,1-n};
  for (int t=n*n-1; t>=0; --t) {
    int i=order[t], k=direction[i];
    if (k<0) continue;
    int j=i+delta[k];
    float gradient=(stage[i]-stage[j])/(k%2 ? 28.28427f : 20.f);
    settled[i]=load[i]*.28f/(1.f+35.f*gradient);
    load[j]+=load[i]-settled[i];
  }
}

// A Jacobi step gathers symmetric talus flux and incises the steepest
// downhill face by stream power. Bound incision by the available drop.
__global__ void evolve(int n, const float *bed, const float *area, const float *rock,
                       float *next, float *sediment) {
  int i=blockIdx.x*blockDim.x+threadIdx.x;
  if (i>=n*n) return;
  float h=bed[i];
  if (i<n || i>=n*(n-1) || i%n==0 || i%n==n-1 || h<=0) {
    next[i]=h;
    return;
  }
  float slide=0, slope=0;
  for (int y=-1; y<=1; ++y) for (int x=-1; x<=1; ++x) {
    if (!(x || y)) continue;
    float dh=bed[i+y*n+x]-h;
    float length=(x && y) ? 28.28427f : 20.f;
    float excess=fmaxf(fabsf(dh)-.72f*length,0.f);
    slide+=copysignf(excess,dh);
    slope=fmaxf(slope,-dh/length);
  }
  float cut=fminf(3.f, (.11f+.105f*sqrtf(area[i]))*rock[i])*slope;
  sediment[i]+=cut;
  next[i]=fmaxf(.1f,h+slide*.049f-cut);
}

#define GPU(expr) do { cudaError_t e=(expr); if(e!=cudaSuccess) return cudaGetErrorString(e); } while(0)
extern "C" const char *erode(int n, float *bed, const float *area, const float *rock, float *load) {
  float *a,*b,*drain,*geology,*sediment;
  size_t bytes=n*n*sizeof(float);
  GPU(cudaMalloc(&a,bytes));
  GPU(cudaMalloc(&b,bytes));
  GPU(cudaMalloc(&drain,bytes));
  GPU(cudaMalloc(&geology,bytes));
  GPU(cudaMalloc(&sediment,bytes));
  GPU(cudaMemcpy(a,bed,bytes,cudaMemcpyHostToDevice));
  GPU(cudaMemcpy(drain,area,bytes,cudaMemcpyHostToDevice));
  GPU(cudaMemcpy(geology,rock,bytes,cudaMemcpyHostToDevice));
  GPU(cudaMemset(sediment,0,bytes));
  for (int t=0;t<12;++t) {
    evolve<<<(n*n+255)/256,256>>>(n,a,drain,geology,b,sediment);
    GPU(cudaGetLastError());
    std::swap(a,b);
  }
  GPU(cudaMemcpy(bed,a,bytes,cudaMemcpyDeviceToHost));
  GPU(cudaMemcpy(load,sediment,bytes,cudaMemcpyDeviceToHost));
  for (auto p : {a,b,drain,geology,sediment}) GPU(cudaFree(p));
  return nullptr;
}

// Breach high divides along the escape path before the final flood.
// Keep a shallow pool at the bottom of the basin. Carry the lowest
// upstream spill elevation downstream in one reverse traversal.
extern "C" void breach(int n, float *bed, const int *direction, const int *order,
                       const float *original, const float *grain) {
  const int delta[] = {1,n+1,n,n-1,-1,-n-1,-n,1-n};
  std::vector<float> limit(n*n);
  for (int t=n*n-1; t>=0; --t) {
    int i=order[t], k=direction[i];
    if (k<0) continue;
    float rim=bed[i]+std::min(15.f,1.2f+.018f*bed[i]);
    if (limit[i]>0) {
      bed[i]=std::min(bed[i],limit[i]);
      rim=std::min(rim,limit[i]);
    }
    int j=i+delta[k];
    if (!limit[j] || limit[j]>rim) limit[j]=rim;
  }

  // Grow the gorge sides from every incised cell up to the original
  // hillside. A fixed search radius leaves a vertical wall at its edge.
  // Lowest first, so an overlapping ravine only deepens the shared cut.
  // Measure straight back to the cell that started each wall. Summing the
  // steps along the grid would shave the mountains into eight-sided pyramids.
  using Cell = std::tuple<float,int,int>;
  std::priority_queue<Cell, std::vector<Cell>, std::greater<Cell>> front;
  for (int i=0; i<n*n; ++i)
    if (bed[i]<original[i]) front.emplace(bed[i],i,i);
  std::vector<float> foot(bed,bed+n*n);
  while (!front.empty()) {
    const auto [level,i,from] = front.top();
    front.pop();
    if (level>bed[i]) continue;
    for (int k=0; k<8; ++k) {
      int j=i+delta[k];
      if (j<0 || j>=n*n || std::abs(i%n-j%n)>1) continue;
      // Loose talus rises 13 to 21 m per 20 m run with the strength of the
      // rock. Leave a little of the original relief in deep cuts where
      // intact rock stands steeper.
      float toe=foot[from]+(13.f+8.f*grain[j])*std::hypot(float(j%n-from%n),float(j/n-from/n));
      if (toe>=bed[j]) continue;
      float wall=std::max(level,toe+.04f*(original[j]-toe));
      if (wall>=bed[j]) continue;
      bed[j]=wall;
      front.emplace(wall,j,from);
    }
  }
}
