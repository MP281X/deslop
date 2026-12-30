import json
import struct


def container(model, binary):
    header = json.dumps(model, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    return (
        struct.pack('<4sIII4s', b'glTF', 2, 28 + len(header) + len(binary), len(header), b'JSON')
        + header
        + struct.pack('<I4s', len(binary), b'BIN\0')
        + binary
    )
