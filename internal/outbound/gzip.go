package outbound

import (
	"bufio"
	"compress/gzip"
	"io"
)

// node-fetch 3.3.2 src/index.js:292-306 uses Z_SYNC_FLUSH on gzip
// responses. Track the transport separately because Go reports the same
// io.ErrUnexpectedEOF for a short HTTP entity and a missing gzip footer.
type gzipInput struct {
	body io.Reader
	eof  bool
}

func (s *gzipInput) Read(p []byte) (int, error) {
	n, err := s.body.Read(p)
	s.eof = err == io.EOF
	return n, err
}

type gzipStream struct {
	source gzipInput
	input  *bufio.Reader
	member *gzip.Reader
	next   bool
}

func openGzip(body io.Reader) (io.ReadCloser, error) {
	g := &gzipStream{source: gzipInput{body: body}}
	g.input = bufio.NewReader(&g.source)
	member, err := gzip.NewReader(g.input)
	if err != nil {
		return nil, err
	}
	g.member = member
	g.member.Multistream(false)
	return g, nil
}

// Stock accepts both concatenated members and trailing zero padding.
// A ByteReader preserves the boundary and lets Reset reuse the inflater.
// Drain padding to the actual HTTP end, retaining read errors.
func (g *gzipStream) nextMember() error {
	first, err := g.input.Peek(1)
	if err != nil {
		return err
	}
	if first[0] == 0 {
		for {
			b, err := g.input.ReadByte()
			if err != nil {
				return err
			}
			if b != 0 {
				return gzip.ErrHeader
			}
		}
	}
	if err := g.member.Reset(g.input); err != nil {
		return err
	}
	g.member.Multistream(false)
	return nil
}

func (g *gzipStream) Read(p []byte) (int, error) {
	for {
		if g.next {
			if err := g.nextMember(); err != nil {
				return 0, err
			}
			g.next = false
		}
		n, err := g.member.Read(p)
		if err == io.ErrUnexpectedEOF && g.source.eof {
			return n, io.EOF
		}
		if err != io.EOF {
			return n, err
		}
		// Return a complete event before waiting for the next member.
		g.next = true
		if n > 0 {
			return n, nil
		}
	}
}

func (g *gzipStream) Close() error {
	// flate.Close can repeat the last Read error on a sync-flushed stream.
	err := g.member.Close()
	if err == io.ErrUnexpectedEOF && g.source.eof {
		return nil
	}
	return err
}
