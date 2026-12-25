// Put into an app in the Simulator by `motion.js`: writes one line per frame, so the same build can be watched before and after a change.
// Times are the Mac's clock in milliseconds. Processor time is what a frame cost, however busy the Mac is; the gap is what was seen.
#import <ImageIO/ImageIO.h>
#import <UIKit/UIKit.h>
#import <mach/mach.h>
#import <pthread.h>
#import <stdatomic.h>
#import <time.h>

static atomic_int decodes;
static FILE *out;

static CGImageRef decode(CGImageSourceRef source, size_t index, CFDictionaryRef options) {
	atomic_fetch_add(&decodes, 1);
	return CGImageSourceCreateThumbnailAtIndex(source, index, options);
}
__attribute__((used, section("__DATA,__interpose"))) static struct { const void *ours, *theirs; } interposed = {
	(const void *)decode, (const void *)CGImageSourceCreateThumbnailAtIndex};

static double spent(mach_port_t thread) {
	thread_basic_info_data_t info;
	mach_msg_type_number_t count = THREAD_BASIC_INFO_COUNT;
	if (thread_info(thread, THREAD_BASIC_INFO, (thread_info_t)&info, &count) != KERN_SUCCESS) return 0;
	return (info.user_time.seconds + info.system_time.seconds) * 1e3 + (info.user_time.microseconds + info.system_time.microseconds) / 1e3;
}

// This thread's own, exactly.
static double here(void) {
	return clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) / 1e6;
}

// The instructions this thread ran, in millions: the same however busy the Mac is. The system counts them for the calling thread alone.
extern int thread_selfcounts(uint32_t kind, void *counts, size_t size);
static double instructions(void) {
	uint64_t counts[2] = {0};
	return thread_selfcounts(1, counts, sizeof counts) == 0 ? counts[0] / 1e6 : 0;
}

// The thread React runs the app's JavaScript on, once it is there.
static mach_port_t script(void) {
	static mach_port_t found;
	static int waited;
	if (found || waited++ % 60) return found;
	thread_act_array_t threads;
	mach_msg_type_number_t count;
	if (task_threads(mach_task_self(), &threads, &count) != KERN_SUCCESS) return 0;
	for (mach_msg_type_number_t at = 0; at < count; at++) {
		char name[128] = "";
		pthread_t thread = pthread_from_mach_thread_np(threads[at]);
		if (thread) pthread_getname_np(thread, name, sizeof name);
		if (strstr(name, "JavaScript")) found = threads[at];
	}
	vm_deallocate(mach_task_self(), (vm_address_t)threads, count * sizeof(thread_act_t));
	return found;
}

@interface DeslopFrames : NSObject
@end

@implementation DeslopFrames {
	CADisplayLink *_link;
	UIWindow *_window;
	CFTimeInterval _last;
	// What counting itself took, which is not the app's.
	double _own, _work;
}

- (void)start {
	_link = [CADisplayLink displayLinkWithTarget:self selector:@selector(frame:)];
	_link.preferredFrameRateRange = CAFrameRateRangeMake(60, 120, 120);
	[_link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}

- (UIWindow *)window {
	for (UIScene *scene in UIApplication.sharedApplication.connectedScenes)
		if ([scene isKindOfClass:UIWindowScene.class])
			for (UIWindow *window in ((UIWindowScene *)scene).windows)
				if (window.isKeyWindow) return window;
	return nil;
}

- (void)frame:(CADisplayLink *)link {
	double began = here(), ran = instructions();
	if (!_window) _window = [self window];
	CFTimeInterval now = CACurrentMediaTime();
	fprintf(out, "%.2f,%.2f,%.2f,%.2f,%.2f,%d,%.0fx%.0f,%.2f\n", now * 1e3, _last ? (now - _last) * 1e3 : 0, link.duration * 1e3,
		began - _own, spent(script()), atomic_load(&decodes), _window.bounds.size.width, _window.bounds.size.height, ran - _work);
	fflush(out);
	_last = now;
	_own += here() - began;
	_work += instructions() - ran;
}

@end

__attribute__((constructor)) static void begin(void) {
	const char *path = getenv("DESLOP_FRAMES");
	if (!path || !(out = fopen(path, "w"))) return;
	dispatch_async(dispatch_get_main_queue(), ^{
		static DeslopFrames *frames;
		frames = [DeslopFrames new];
		[frames start];
	});
}
