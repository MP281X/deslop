// Put into an app in the Simulator by `motion.js`: writes one line per frame, so the same build can be watched before and after a change.
// Times are the Mac's clock in milliseconds. Processor time is what a frame cost, however busy the Mac is; the gap is what was seen.
#import <ImageIO/ImageIO.h>
#import <UIKit/UIKit.h>
#import <mach/mach.h>
#import <pthread.h>
#import <stdatomic.h>

static atomic_int decodes;
static FILE *out;
static double angle = -1;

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
	UIWindow *_watched;
	mach_port_t _main;
	CFTimeInterval _last;
}

- (void)start {
	_main = mach_thread_self();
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

// How wide the app itself is drawn, which follows its window a moment later while JavaScript sets it.
static double drawn(UIView *view) {
	if ([NSStringFromClass(view.class) containsString:@"HostingView"] && view.bounds.size.width > 200) return view.bounds.size.width;
	for (UIView *child in view.subviews) {
		double width = drawn(child);
		if (width) return width;
	}
	return 0;
}

- (void)frame:(CADisplayLink *)link {
	UIWindow *window = [self window];
	if (window && window != _watched) {
		_watched = window;
		[window addInteraction:[[UIHingeInteraction alloc] initWithUpdateHandler:^(UIHingeInteraction *hinge, UIHingeInteractionUpdate *update) {
			if (update.hinge) angle = update.hinge.angle * 180 / M_PI;
		}]];
	}
	CFTimeInterval now = CACurrentMediaTime();
	fprintf(out, "%.2f,%.2f,%.2f,%.2f,%.2f,%d,%.0fx%.0f,%.0f,%.1f\n", NSDate.date.timeIntervalSince1970 * 1e3, _last ? (now - _last) * 1e3 : 0,
		link.duration * 1e3, spent(_main), spent(script()), atomic_load(&decodes), window.bounds.size.width, window.bounds.size.height, drawn(window), angle);
	fflush(out);
	_last = now;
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
