// @file helpers_test.go
// @description Small query helpers shared by the workspace tests.
package workspaces_test

import "ganigeorgiev.com/pocketbase/dbx"

func dbxEq(field, value string) dbx.Expression {
	return dbx.HashExp{field: value}
}
