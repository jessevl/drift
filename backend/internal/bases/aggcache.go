// @file aggcache.go
// @description The aggregate cache: aggregate and pivot results kept by base, rows epoch and the request, least recently used out first.
// Used by: routes (Aggregate, Pivot), the charts, pivots and group headers that ask the same question again.
//
// A chart, a dashboard or a group header asks the same aggregate again whenever it is drawn; until a row of the base
// changes the answer is the same. The key holds the rows epoch (base.go), which every row write, import and recompute
// moves, so an entry goes stale by itself. It also holds the request with the viewer (a filter can say "me") and the
// schema document's hash, since a changed view filter or field changes the answer without moving the epoch. Entries are
// small (at most 200 groups, 2,000 points or a pivot of 10,000 cells); the cache holds aggCacheSize of them.
package bases

import (
	"container/list"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"sync"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
)

const aggCacheSize = 512

type aggEntry struct {
	key string
	res any // *AggregateResult or *PivotResult
}

var (
	aggMu    sync.Mutex
	aggOrder = list.New() // front: most recently used
	aggByKey = map[string]*list.Element{}
)

func aggregateKey(b *Base, me string, req AggregateRequest) string { return resultKey(b, me, "a", req) }

// resultKey is the cache key of a request of some kind ("a" aggregate, "p" pivot) on a base, for a viewer, today.
func resultKey(b *Base, me, kind string, req any) string {
	body, _ := json.Marshal(req)
	doc := []byte(b.rawDoc)
	if len(doc) == 0 {
		doc, _ = json.Marshal(b.Doc)
	}
	sum := sha256.New()
	sum.Write([]byte(kind))
	sum.Write(body)
	sum.Write([]byte{0})
	sum.Write([]byte(me))
	sum.Write([]byte{0})
	sum.Write(doc)
	sum.Write([]byte(clock().UTC().Format("2006-01-02"))) // relative date filters without the client's day use the server's
	return b.ID + "|" + epochOf(b.ID) + "|" + hex.EncodeToString(sum.Sum(nil)[:12])
}

// Aggregate groups the rows that match and measures each group, from the cache while the base's rows are unchanged.
func Aggregate(app core.App, b *Base, me string, req AggregateRequest) (*AggregateResult, error) {
	key := aggregateKey(b, me, req)
	if res, ok := cacheGet(key); ok {
		if req.Points == nil {
			noteShape(app, b, req) // a cached answer is a use too: it counts towards the indexes the shape needs
		}
		return res.(*AggregateResult), nil
	}
	res, err := aggregateUncached(app, b, me, req)
	if err != nil {
		return nil, err
	}
	if res.RowsEpoch != epochOf(b.ID) || key != aggregateKey(b, me, req) {
		return res, nil // a write landed while the answer was read: do not keep it
	}
	cachePut(key, res)
	return res, nil
}

// cacheGet returns a kept result and marks it recently used.
func cacheGet(key string) (any, bool) {
	aggMu.Lock()
	defer aggMu.Unlock()
	el, ok := aggByKey[key]
	if !ok {
		return nil, false
	}
	aggOrder.MoveToFront(el)
	return el.Value.(*aggEntry).res, true
}

// cachePut keeps a result, dropping the least recently used ones past the cache's size.
func cachePut(key string, res any) {
	aggMu.Lock()
	defer aggMu.Unlock()
	if el, ok := aggByKey[key]; ok {
		el.Value.(*aggEntry).res = res
		aggOrder.MoveToFront(el)
		return
	}
	aggByKey[key] = aggOrder.PushFront(&aggEntry{key: key, res: res})
	for aggOrder.Len() > aggCacheSize {
		last := aggOrder.Back()
		aggOrder.Remove(last)
		delete(aggByKey, last.Value.(*aggEntry).key)
	}
}
