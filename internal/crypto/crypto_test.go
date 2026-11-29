package crypto

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestEncryptDecryptRoundTrip(t *testing.T) {
	key := DeriveKey("test-secret-key-for-tango")
	original := []byte(`{"token": "Bearer abc123", "cookie": "session=xyz"}`)

	encrypted, err := Encrypt(original, key)
	require.NoError(t, err)
	assert.NotEmpty(t, encrypted)
	assert.NotEqual(t, string(original), encrypted)

	decrypted, err := Decrypt(encrypted, key)
	require.NoError(t, err)
	assert.Equal(t, original, decrypted)
}

func TestDecryptWithWrongKey(t *testing.T) {
	key1 := DeriveKey("correct-key")
	key2 := DeriveKey("wrong-key")

	encrypted, err := Encrypt([]byte("secret data"), key1)
	require.NoError(t, err)

	_, err = Decrypt(encrypted, key2)
	assert.Error(t, err)
}

func TestEncryptProducesDifferentCiphertexts(t *testing.T) {
	key := DeriveKey("test-key")
	plaintext := []byte("same input")

	enc1, err := Encrypt(plaintext, key)
	require.NoError(t, err)
	enc2, err := Encrypt(plaintext, key)
	require.NoError(t, err)

	assert.NotEqual(t, enc1, enc2)
}

func TestDeriveKeyDeterministic(t *testing.T) {
	k1 := DeriveKey("same-secret")
	k2 := DeriveKey("same-secret")
	assert.Equal(t, k1, k2)
	assert.Len(t, k1, 32)
}
