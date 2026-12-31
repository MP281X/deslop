// The figure of the opening: what it is drawn from, and which share of the work brings each part. In pixels of its own sheet, three to one of the camera's.

export type Box = {readonly height: number; readonly width: number; readonly x: number; readonly y: number}

export type Point = readonly [x: number, y: number, breadth: number]
// A strip of cloth or leather along `path`, each point with its breadth. It unrolls from its first point while the work goes `from` … `to`, turned by `turn` degrees at first.
export type Band = {
	readonly from: number
	readonly path: readonly [Point, ...Point[]]
	readonly to: number
	readonly turn: number
}

// A painted piece, which flies in on an arc from `dx`, `dy` and lands with its weight. The page has a picture for each.
export type Piece = {
	readonly arc: number
	readonly box: Box
	readonly dx: number
	readonly dy: number
	readonly from: number
	readonly id: string
	readonly to: number
	readonly turn: number
	readonly weight: number
}

// In the order they come, and all behind the pieces.
export const BANDS: readonly Band[] = [
	// The right leg.
	{
		from: 0.014,
		path: [
			[1063, 1659, 7],
			[1070, 1675, 10],
			[1077, 1691, 13],
			[1084, 1707, 15],
			[1090, 1722, 17],
			[1095, 1738, 16],
			[1099, 1754, 15],
			[1103, 1770, 14],
			[1109, 1784, 14],
			[1120, 1794, 14],
			[1134, 1795, 15],
			[1145, 1790, 16],
			[1151, 1778, 15],
			[1148, 1763, 14],
			[1157, 1775, 11],
			[1161, 1762, 7]
		],
		to: 0.266,
		turn: -35
	},
	// The left leg.
	{
		from: 0.046,
		path: [
			[1031, 1646, 7],
			[1016, 1657, 8],
			[1002, 1667, 10],
			[988, 1678, 12],
			[975, 1690, 15],
			[962, 1702, 17],
			[950, 1715, 17],
			[938, 1728, 16],
			[928, 1741, 14],
			[918, 1755, 13],
			[909, 1770, 12],
			[900, 1784, 13],
			[891, 1796, 13],
			[880, 1806, 13],
			[869, 1806, 12],
			[877, 1793, 10]
		],
		to: 0.278,
		turn: 31
	},
	// The lower tail of the scarf.
	{
		from: 0.118,
		path: [
			[1044, 1596, 15],
			[1021, 1606, 14],
			[997, 1616, 12],
			[973, 1626, 10],
			[948, 1634, 7],
			[924, 1642, 6],
			[899, 1647, 6],
			[875, 1650, 6],
			[851, 1651, 7],
			[829, 1651, 7],
			[809, 1653, 7],
			[790, 1658, 6],
			[773, 1665, 5],
			[758, 1674, 3],
			[741, 1680, 2],
			[719, 1681, 0]
		],
		to: 0.45,
		turn: 29
	},
	// The right arm.
	{
		from: 0.262,
		path: [
			[1117, 1504, 10],
			[1123, 1514, 10],
			[1129, 1523, 10],
			[1135, 1532, 10],
			[1141, 1541, 12],
			[1147, 1550, 14],
			[1154, 1559, 16],
			[1160, 1568, 17],
			[1166, 1577, 18],
			[1173, 1585, 16],
			[1179, 1593, 14],
			[1186, 1602, 12],
			[1191, 1611, 10],
			[1195, 1620, 10],
			[1196, 1631, 10],
			[1197, 1621, 10]
		],
		to: 0.53,
		turn: -51
	},
	// The left arm.
	{
		from: 0.284,
		path: [
			[1135, 1492, 8],
			[1136, 1505, 9],
			[1138, 1518, 10],
			[1140, 1532, 10],
			[1142, 1544, 9],
			[1146, 1557, 9],
			[1152, 1569, 10],
			[1160, 1579, 12],
			[1170, 1587, 13],
			[1182, 1592, 13],
			[1195, 1595, 13],
			[1208, 1596, 11],
			[1221, 1596, 9],
			[1234, 1595, 7],
			[1247, 1593, 6],
			[1261, 1591, 6]
		],
		to: 0.505,
		turn: 45
	},
	// The upper tail of the scarf.
	{
		from: 0.38,
		path: [
			[1099, 1478, 11],
			[1071, 1488, 13],
			[1043, 1498, 15],
			[1014, 1507, 15],
			[985, 1516, 13],
			[956, 1524, 11],
			[926, 1531, 8],
			[896, 1536, 6],
			[866, 1541, 5],
			[837, 1546, 5],
			[808, 1552, 5],
			[780, 1561, 5],
			[754, 1574, 5],
			[728, 1589, 4],
			[701, 1602, 3],
			[671, 1607, 0]
		],
		to: 0.69,
		turn: 28
	},
	// The neck.
	{
		from: 0.506,
		path: [
			[1143, 1482, 8],
			[1145, 1485, 11],
			[1149, 1484, 13],
			[1153, 1480, 14],
			[1155, 1476, 14],
			[1156, 1471, 13],
			[1156, 1466, 13],
			[1156, 1461, 13],
			[1157, 1456, 14],
			[1157, 1451, 15],
			[1158, 1446, 16],
			[1158, 1441, 16],
			[1159, 1436, 14],
			[1160, 1431, 11],
			[1161, 1426, 8],
			[1162, 1421, 6]
		],
		to: 0.823,
		turn: -28
	}
]

// Each over the one before it.
export const PIECES: readonly Piece[] = [
	{
		arc: 45,
		box: {height: 241, width: 462, x: 766, y: 1716},
		dx: -63,
		dy: -119,
		from: 0.003,
		id: 'boots',
		to: 0.193,
		turn: -9,
		weight: 9
	},
	{
		arc: -68,
		box: {height: 190, width: 326, x: 823, y: 1590},
		dx: -183,
		dy: -58,
		from: 0.115,
		id: 'belt',
		to: 0.342,
		turn: -22,
		weight: 14
	},
	{
		arc: -35,
		box: {height: 128, width: 219, x: 966, y: 1457},
		dx: -145,
		dy: -106,
		from: 0.253,
		id: 'mantle',
		to: 0.489,
		turn: 19,
		weight: 12
	},
	{
		arc: -40,
		box: {height: 126, width: 75, x: 1172, y: 1378},
		dx: 112,
		dy: -46,
		from: 0.666,
		id: 'mask',
		to: 0.935,
		turn: 20,
		weight: 6
	},
	{
		arc: -71,
		box: {height: 136, width: 253, x: 992, y: 1347},
		dx: -175,
		dy: -114,
		from: 0.487,
		id: 'hood',
		to: 0.743,
		turn: -14,
		weight: 17
	},
	{
		arc: -40,
		box: {height: 275, width: 419, x: 976, y: 1547},
		dx: -150,
		dy: 120,
		from: 0.372,
		id: 'sword',
		to: 0.66,
		turn: 16,
		weight: 12
	}
]

// The middle of the grip. Sword and both hands are one piece that turns about it, so at no moment is the grip empty.
export const GRIP = {x: 1311, y: 1627} as const

// The figure as it sits and waits, and the one drawn in ink for a browser that can't play.
export const SEATS: readonly {readonly box: Box; readonly id: string}[] = [
	{box: {height: 192, width: 197, x: 993, y: 1604}, id: 'back'},
	{box: {height: 742, width: 678, x: 906, y: 1322}, id: 'ink'},
	{box: {height: 194, width: 269, x: 940, y: 1600}, id: 'low'},
	{box: {height: 340, width: 509, x: 846, y: 1702}, id: 'still'},
	{box: {height: 141, width: 236, x: 954, y: 1620}, id: 'up'}
]

// The bare blade beside it, upright, and the ground it falls to.
export const BLADE: Box = {height: 568, width: 273, x: 1165, y: 1148}
export const GROUND = 2030
