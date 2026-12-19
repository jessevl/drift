// @file command.go
// @description The `drift index` command: writes the index folder by hand, without a server.
// Used by: cmd/drift (RegisterCommand).
package index

import (
	"context"
	"fmt"

	"ganigeorgiev.com/pocketbase/pocketbase/core"
	"github.com/spf13/cobra"
)

// RegisterCommand adds `index` to the app's root command.
func RegisterCommand(app core.App, root *cobra.Command) {
	var ifChanged bool
	cmd := &cobra.Command{
		Use:   "index",
		Short: "Write the readable index of the stored files (<storage>/index/)",
		Long: "Writes <storage>/index/<workspace id>.tsv for every workspace and README.txt, so a backup of the files can be read by name. " +
			"Use --dir to name the data folder. Stop the server first for a copy you are about to back up; the server also writes the index every night and when it stops.",
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			// The same step serve takes first: an older data folder is brought to this version before it is read.
			if err := app.RunAllMigrations(); err != nil {
				return err
			}
			res, err := Write(context.Background(), app, Options{Force: !ifChanged})
			if err != nil {
				return err
			}
			fmt.Fprintf(cmd.OutOrStdout(), "index: %d written, %d unchanged, %d removed (storage folder %s/)\n", res.Written, res.Skipped, res.Removed, Folder)
			return nil
		},
	}
	cmd.Flags().BoolVar(&ifChanged, "if-changed", false, "write only the workspaces that changed since their index was written")
	root.AddCommand(cmd)
}
