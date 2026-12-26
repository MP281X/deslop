import {assert, it} from '@effect/vitest'

import {Option, Schema} from 'effect'

import {MediaMetadata} from './contract.ts'
import {captionTracks, captionTranscript, withoutAddresses, ytDlpRun} from './media-text.ts'

it('keeps authored alternatives and automatic captions in the original language', () => {
	assert.deepStrictEqual(
		captionTracks(
			Schema.decodeSync(MediaMetadata)({
				automatic_captions: {af: [{}], en: [{}], 'en-orig': [{}], it: [{}]},
				subtitles: {it: [{}]},
				title: 'A talk'
			})
		),
		[
			{authored: false, language: 'en'},
			{authored: false, language: 'en-orig'},
			{authored: true, language: 'it'}
		]
	)
})

it('reads caption cue settings, markup and escapes', () => {
	assert.strictEqual(
		captionTranscript({
			authored: false,
			vtt: 'WEBVTT\n\n1\n00:00:10.000 --> 00:00:12.000 align:start\n<c>Tom &amp; Jerry</c> &lt;3'
		}),
		'[00:10] Tom & Jerry <3\n'
	)
})

it('keeps every cue line and collapses only the rolling overlap', () => {
	assert.strictEqual(
		captionTranscript({
			authored: false,
			vtt: 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nfirst line\nsecond line\n\n00:00:03.000 --> 00:00:05.000\nsecond line\nthird line'
		}),
		'[00:01] first line\n[00:01] second line\n[00:03] third line\n'
	)
	assert.strictEqual(
		captionTranscript({
			authored: true,
			vtt: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nYes.\n\n00:00:02.000 --> 00:00:03.000\nYes.'
		}),
		'[00:01] Yes.\n[00:02] Yes.\n'
	)
})

it('hands yt-dlp its proxy only on stdin and keeps every part of it out of what yt-dlp reports', () => {
	const proxy = "http://user-42:p%40ss'w%23rd@proxy.example:7777"
	assert.deepStrictEqual(ytDlpRun(['--no-playlist', 'https://example.com/clip'], Option.some(proxy)), {
		args: ['--config-locations', '-', '--no-playlist', 'https://example.com/clip'],
		stdin: Option.some(`--proxy 'http://user-42:p%40ss'"'"'w%23rd@proxy.example:7777'\n`)
	})
	assert.deepStrictEqual(ytDlpRun(['https://example.com/clip'], Option.none()), {
		args: ['https://example.com/clip'],
		stdin: Option.none()
	})
	assert.strictEqual(
		withoutAddresses(
			`Reading options from STDIN - EOF (Ctrl+D) to end:\nERROR: Unable to connect to proxy ${proxy}\nlogin user-42 p@ss'w#rd failed for https://video.example/clip?signature=1`,
			Option.some(proxy)
		),
		'ERROR: Unable to connect to proxy <proxy>\nlogin <proxy> <proxy> failed for <link>'
	)
})
