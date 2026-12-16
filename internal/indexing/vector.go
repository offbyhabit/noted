package indexing

import (
	"encoding/binary"
	"errors"
	"math"

	"noted/internal/localai"
)

const EncodingVersion = 1

var ErrEmbedding = errors.New("embedding encoding or dimensions are invalid")

func EncodeVector(vector []float32) ([]byte, error) {
	if len(vector) < 1 || len(vector) > localai.MaxDimensions {
		return nil, ErrEmbedding
	}
	data := make([]byte, 4+len(vector)*4)
	binary.LittleEndian.PutUint16(data[0:2], EncodingVersion)
	binary.LittleEndian.PutUint16(data[2:4], uint16(len(vector)))
	nonzero := false
	for i, value := range vector {
		if math.IsNaN(float64(value)) || math.IsInf(float64(value), 0) {
			return nil, ErrEmbedding
		}
		nonzero = nonzero || value != 0
		binary.LittleEndian.PutUint32(data[4+i*4:], math.Float32bits(value))
	}
	if !nonzero {
		return nil, ErrEmbedding
	}
	return data, nil
}

func DecodeVector(data []byte, dimension, version int) ([]float32, error) {
	if dimension < 1 || dimension > localai.MaxDimensions || len(data) != 4+4*dimension ||
		version != EncodingVersion || int(binary.LittleEndian.Uint16(data[:2])) != version ||
		int(binary.LittleEndian.Uint16(data[2:4])) != dimension {
		return nil, ErrEmbedding
	}
	vector := make([]float32, dimension)
	nonzero := false
	for i := range vector {
		value := math.Float32frombits(binary.LittleEndian.Uint32(data[4+i*4:]))
		if math.IsNaN(float64(value)) || math.IsInf(float64(value), 0) {
			return nil, ErrEmbedding
		}
		nonzero = nonzero || value != 0
		vector[i] = value
	}
	if !nonzero {
		return nil, ErrEmbedding
	}
	return vector, nil
}
