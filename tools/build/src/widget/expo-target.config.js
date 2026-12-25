/** @param {{name: string}} config */
function targetConfig(config) {
	return {
		bundleIdentifier: '.widget',
		deploymentTarget: '27.1',
		displayName: config.name,
		name: `${config.name}Widget`,
		type: 'widget'
	}
}

export {targetConfig as 'module.exports'}
