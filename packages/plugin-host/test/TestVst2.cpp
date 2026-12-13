// A tiny VST2 effect written against the VST 2.4 binary interface (no SDK headers needed, Windows 64-bit): gain 0.5,
// one parameter, and an editor window. It is the test subject for the host's VST2 hosting (e2e-vst2.mjs): the host
// must load it, process clean audio and open and close its editor without crashing (issue #332).
#include <windows.h>
#include <cstdint>
#include <cstdio>
#include <cstring>

struct Eff;
typedef intptr_t (*Dispatch) (Eff*, int32_t, int32_t, intptr_t, void*, float);
typedef void (*Process) (Eff*, float**, float**, int32_t);
typedef void (*SetParam) (Eff*, int32_t, float);
typedef float (*GetParam) (Eff*, int32_t);
typedef intptr_t (*HostCallback) (Eff*, int32_t, int32_t, intptr_t, void*, float);

struct Eff
{
    int32_t magic; Dispatch dispatcher; Process process; SetParam setParameter; GetParam getParameter;
    int32_t numPrograms, numParams, numInputs, numOutputs, flags; intptr_t resvd1, resvd2;
    int32_t initialDelay, realQualities, offQualities; float ioRatio; void* object; void* user;
    int32_t uniqueID, version; Process processReplacing; void* processDoubleReplacing; char future[56];
};
struct Rect { short top, left, bottom, right; };

static float gain = 0.5f;
static HWND editor = nullptr;

static void processReplacing (Eff*, float** in, float** out, int32_t n)
{
    static int calls = 0; if (calls++ < 3) { std::fprintf (stderr, "[vst2] processReplacing frames=%d in=%p out=%p\n", n, (void*) in, (void*) out); std::fflush (stderr); }
    for (int c = 0; c < 2; ++c)
        for (int i = 0; i < n; ++i)
            out[c][i] = in[c][i] * gain;
}
static void setParameter (Eff*, int32_t i, float v) { if (i == 0) gain = v; }
static float getParameter (Eff*, int32_t i) { return i == 0 ? gain : 0.0f; }

static LRESULT CALLBACK wndProc (HWND h, UINT m, WPARAM w, LPARAM l)
{
    if (m == WM_PAINT)
    {
        PAINTSTRUCT ps; HDC dc = BeginPaint (h, &ps);
        RECT r; GetClientRect (h, &r); FillRect (dc, &r, (HBRUSH) GetStockObject (GRAY_BRUSH));
        TextOutA (dc, 10, 10, "AMS Test VST2", 13);
        EndPaint (h, &ps); return 0;
    }
    return DefWindowProcA (h, m, w, l);
}

static intptr_t dispatch (Eff* e, int32_t op, int32_t idx, intptr_t val, void* p, float)
{
    std::fprintf (stderr, "[vst2] dispatcher op=%d index=%d value=%lld ptr=%p\n", op, idx, (long long) val, p); std::fflush (stderr);
    static Rect rect { 0, 0, 120, 300 };
    switch (op)
    {
        case 1: delete e; return 0;                                          // effClose
        case 6: std::strcpy ((char*) p, ""); return 0;                       // effGetParamLabel
        case 7: std::snprintf ((char*) p, 8, "%.2f", gain); return 0;        // effGetParamDisplay
        case 8: std::strcpy ((char*) p, "Gain"); return 0;                   // effGetParamName
        case 13: *(Rect**) p = &rect; return 1;                              // effEditGetRect
        case 14:                                                             // effEditOpen: p is the parent window
        {
            WNDCLASSA wc {}; wc.lpfnWndProc = wndProc; wc.hInstance = GetModuleHandleA (nullptr);
            wc.lpszClassName = "AMSTestVst2Editor"; RegisterClassA (&wc);
            editor = CreateWindowExA (0, wc.lpszClassName, "", WS_CHILD | WS_VISIBLE, 0, 0, 300, 120, (HWND) p, nullptr, wc.hInstance, nullptr);
            return editor != nullptr;
        }
        case 15: if (editor) DestroyWindow (editor); editor = nullptr; return 0; // effEditClose
        case 35: return 1;                                                   // effGetPlugCategory: effect
        case 45: std::strcpy ((char*) p, "AMS Test VST2"); return 1;         // effGetEffectName
        case 47: std::strcpy ((char*) p, "AI Music Studio"); return 1;       // effGetVendorString
        case 48: std::strcpy ((char*) p, "AMS Test VST2"); return 1;         // effGetProductString
        case 49: return 1;                                                   // effGetVendorVersion
        case 58: return 2400;                                                // effGetVstVersion
        default: return 0;
    }
}

extern "C" __declspec (dllexport) Eff* VSTPluginMain (HostCallback cb)
{
    std::fprintf (stderr, "[vst2] VSTPluginMain host=%p\n", (void*) cb); std::fflush (stderr);
    Eff* e = new Eff {};
    e->magic = 0x56737450;                  // 'VstP'
    e->dispatcher = dispatch; e->process = processReplacing; e->setParameter = setParameter; e->getParameter = getParameter;
    e->numPrograms = 1; e->numParams = 1; e->numInputs = 2; e->numOutputs = 2;
    e->flags = 1 | 16;                      // has editor | can replace
    e->uniqueID = 0x41744732; e->version = 1; e->processReplacing = processReplacing;
    std::fprintf (stderr, "[vst2] VSTPluginMain returns %p\n", (void*) e); std::fflush (stderr);
    return e;
}
